"use strict";
/* main/sysaudio-loopback.js — 「内录」的原生兜底通道（Windows WASAPI 回环）
 *
 * 为什么需要：Chromium 自带的回环采集（getDisplayMedia + audio:"loopback"）会强行用
 * 「WAVE_FORMAT_PCM」去开设备，部分声卡驱动的混音格式是 WAVE_FORMAT_EXTENSIBLE，
 * 于是 IAudioClient::Initialize 返回 0x88890008（AUDCLNT_E_UNSUPPORTED_FORMAT），
 * 表现为「Could not start audio source」。本通道直接用设备自己的混音格式
 * （GetMixFormat）开回环，不做格式协商，所以不受这个驱动差异影响。
 *
 * 做法：用 powershell.exe 现编一小段 C#（COM 互操作，不依赖任何第三方文件），
 * 把系统正在播放的声音降成「单声道 float32」原始数据从 stdout 吐出来；
 * 主进程解出头部后把数据块按 IPC 转给发起的渲染窗口。
 *   · 头部：4 字节魔数 "MTLB" + int32 采样率 + int32 声道数(=1)
 *   · 正文：float32 小端，按 4 字节对齐分块
 *   · 没有声音播放时回环设备不出包 —— 按墙钟补静音，保证录下来的时长与真实一致
 * 不写任何文件（脚本走 -EncodedCommand），不落在应用目录。 */

const { spawn } = require("child_process");

const CS_SOURCE = String.raw`
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class MtLoopback {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCom {}
  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator {
    int EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
  }
  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice {
    int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
  }
  [ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioClient {
    int Initialize(int shareMode, int streamFlags, long hnsBufferDuration, long hnsPeriodicity, IntPtr pFormat, IntPtr audioSessionGuid);
    int GetBufferSize(out uint numBufferFrames);
    int GetStreamLatency(out long hnsLatency);
    int GetCurrentPadding(out uint numPaddingFrames);
    int IsFormatSupported(int shareMode, IntPtr pFormat, out IntPtr closestMatch);
    int GetMixFormat(out IntPtr deviceFormat);
    int GetDevicePeriod(out long hnsDefault, out long hnsMin);
    int Start();
    int Stop();
    int Reset();
    int SetEventHandle(IntPtr eventHandle);
    int GetService(ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object service);
  }
  [ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioCaptureClient {
    int GetBuffer(out IntPtr data, out uint numFramesToRead, out uint flags, out ulong devicePosition, out ulong qpcPosition);
    int ReleaseBuffer(uint numFramesRead);
    int GetNextPacketSize(out uint numFramesInNextPacket);
  }

  static void Check(int hr, string what) {
    if (hr < 0) throw new Exception(what + " failed: 0x" + ((uint)hr).ToString("X8"));
  }

  public static int Run() {
    try {
      IMMDeviceEnumerator en = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
      IMMDevice dev;
      Check(en.GetDefaultAudioEndpoint(0, 0, out dev), "GetDefaultAudioEndpoint");
      Guid iidAc = new Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2");
      object o;
      Check(dev.Activate(ref iidAc, 23, IntPtr.Zero, out o), "Activate");
      IAudioClient ac = (IAudioClient)o;
      IntPtr pf;
      Check(ac.GetMixFormat(out pf), "GetMixFormat");
      int tag = Marshal.ReadInt16(pf, 0) & 0xFFFF;
      int ch = Marshal.ReadInt16(pf, 2);
      int rate = Marshal.ReadInt32(pf, 4);
      int bits = Marshal.ReadInt16(pf, 14);
      bool isFloat = tag == 3;
      if (tag == 0xFFFE) isFloat = Marshal.ReadInt32(pf, 24) == 3;
      if (ch < 1 || rate < 8000) throw new Exception("bad mix format");
      Check(ac.Initialize(0, 0x00020000, 10000000L, 0L, pf, IntPtr.Zero), "Initialize");
      Guid iidCap = new Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317");
      object oc;
      Check(ac.GetService(ref iidCap, out oc), "GetService");
      IAudioCaptureClient cap = (IAudioCaptureClient)oc;

      Stream so = Console.OpenStandardOutput();
      byte[] head = new byte[12];
      Encoding.ASCII.GetBytes("MTLB").CopyTo(head, 0);
      BitConverter.GetBytes(rate).CopyTo(head, 4);
      BitConverter.GetBytes(1).CopyTo(head, 8);
      so.Write(head, 0, head.Length);
      so.Flush();

      Check(ac.Start(), "Start");
      int bytesPerSample = bits / 8;
      int blockAlign = bytesPerSample * ch;
      Stopwatch sw = Stopwatch.StartNew();
      long framesOut = 0;
      while (true) {
        uint pkt;
        Check(cap.GetNextPacketSize(out pkt), "GetNextPacketSize");
        while (pkt > 0) {
          IntPtr data; uint n; uint flags; ulong dp; ulong qp;
          Check(cap.GetBuffer(out data, out n, out flags, out dp, out qp), "GetBuffer");
          float[] mono = new float[n];
          if ((flags & 2) == 0) {
            byte[] raw = new byte[n * blockAlign];
            Marshal.Copy(data, raw, 0, raw.Length);
            for (int i = 0; i < n; i++) {
              float sum = 0f;
              for (int c = 0; c < ch; c++) {
                int off = i * blockAlign + c * bytesPerSample;
                float v;
                if (isFloat && bits == 32) v = BitConverter.ToSingle(raw, off);
                else if (bits == 16) v = (short)(raw[off] | (raw[off + 1] << 8)) / 32768f;
                else if (bits == 24) v = ((raw[off] << 8) | (raw[off + 1] << 16) | (raw[off + 2] << 24)) / 2147483648f;
                else if (bits == 32) v = BitConverter.ToInt32(raw, off) / 2147483648f;
                else v = 0f;
                sum += v;
              }
              mono[i] = sum / ch;
            }
          }
          Check(cap.ReleaseBuffer(n), "ReleaseBuffer");
          byte[] ob = new byte[n * 4];
          Buffer.BlockCopy(mono, 0, ob, 0, ob.Length);
          so.Write(ob, 0, ob.Length);
          framesOut += n;
          Check(cap.GetNextPacketSize(out pkt), "GetNextPacketSize");
        }
        long expected = (long)(sw.Elapsed.TotalSeconds * rate);
        long deficit = expected - framesOut;
        if (deficit > rate / 20) {
          byte[] z = new byte[deficit * 4];
          so.Write(z, 0, z.Length);
          framesOut += deficit;
        }
        so.Flush();
        Thread.Sleep(10);
      }
    } catch (Exception e) {
      Console.Error.WriteLine(e.Message);
      return 1;
    }
  }
}
`;

const PS_SCRIPT =
  "$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue';\n" +
  "$src = @'\n" +
  CS_SOURCE +
  "\n'@\n" +
  "Add-Type -TypeDefinition $src -Language CSharp\n" +
  "exit ([MtLoopback]::Run())\n";

const MAGIC = Buffer.from("MTLB", "ascii");
const START_TIMEOUT_MS = 25000; /* 含 powershell 现编 C# 的时间 */

function register({ ipcMain, log }) {
  const say = typeof log === "function" ? log : () => {};
  let cur = null; /* { id, child, sender } */
  let seq = 0;

  function stopCur() {
    const c = cur;
    cur = null;
    if (!c) return;
    c.stopped = true;
    try {
      c.child.kill();
    } catch (_) {}
  }

  ipcMain.handle("sysaudio:start", (event) => {
    if (process.platform !== "win32") {
      return { ok: false, error: "unsupported_platform" };
    }
    stopCur();
    const id = ++seq;
    const sender = event.sender;
    return new Promise((resolve) => {
      let settled = false;
      const settle = (r) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(r);
      };
      let child;
      try {
        child = spawn(
          "powershell.exe",
          [
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-EncodedCommand",
            Buffer.from(PS_SCRIPT, "utf16le").toString("base64"),
          ],
          { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
        );
      } catch (err) {
        return resolve({ ok: false, error: String((err && err.message) || err) });
      }
      const c = { id, child, sender, stopped: false };
      cur = c;
      let acc = Buffer.alloc(0);
      let headerDone = false;
      let errText = "";
      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch (_) {}
        settle({ ok: false, error: "start_timeout" });
      }, START_TIMEOUT_MS);

      child.stderr.on("data", (d) => {
        errText = (errText + d.toString("utf8")).slice(-600);
      });
      child.stdout.on("data", (d) => {
        acc = acc.length ? Buffer.concat([acc, d]) : d;
        if (!headerDone) {
          const at = acc.indexOf(MAGIC);
          if (at < 0 || acc.length < at + 12) return;
          const rate = acc.readInt32LE(at + 4);
          headerDone = true;
          acc = acc.subarray(at + 12);
          settle({ ok: true, id, sampleRate: rate });
        }
        const usable = acc.length - (acc.length % 4);
        if (usable <= 0) return;
        const chunk = Buffer.from(acc.subarray(0, usable));
        acc = acc.subarray(usable);
        if (c.stopped) return;
        try {
          if (!sender.isDestroyed()) sender.send("sysaudio:data", { id, buf: chunk });
        } catch (_) {}
      });
      child.on("error", (err) => {
        settle({ ok: false, error: String((err && err.message) || err) });
      });
      child.on("exit", (code) => {
        if (!headerDone) {
          settle({ ok: false, error: (errText || "exit " + code).trim().split(/\r?\n/)[0] });
        } else if (!c.stopped) {
          say("[sysaudio] 回环进程退出 code=" + code + " " + errText.trim());
          try {
            if (!sender.isDestroyed()) {
              sender.send("sysaudio:end", { id, error: errText.trim().split(/\r?\n/)[0] || "" });
            }
          } catch (_) {}
        }
        if (cur === c) cur = null;
      });
    });
  });

  ipcMain.handle("sysaudio:stop", () => {
    stopCur();
    return { ok: true };
  });
}

module.exports = { register, PS_SCRIPT };
