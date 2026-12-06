# Compute sharing (Compute Center)

Even without a high-VRAM discrete GPU, you can run MiniMax H3 video generation, Qwen 2.1 / FLUX 3 Klein images, Breeze TTS 2, YuE2 music, or talking-avatar nodes right from your canvas. And if you own a capable desktop GPU, you can share idle capacity with your own thin laptop, trusted friends, or the wider community to earn W coins.

![Music, speech, video and Remotion pipeline](img/mtnode-flow-02-flow.svg)

## Supported models & the canvas Cloud toggle

All **8 local canvas generation nodes** support one-click switching to remote compute sharing:

- **Video & avatars**: MiniMax-H3 Video, InfiniteTalk, SoulX-FlashHead
- **Local image generation**: Qwen Image 2.1, FLUX 3 Image Klein
- **Audio & speech**: Breeze TTS 2, YuE2 Local Music, MOSS-Music

Each node header includes a compact cloud icon:

- **Off**: Runs on your own GPU through the local single-GPU queue.
- **On (Cloud run)**: Sends the encrypted job to a remote provider. **Cloud runs never occupy your local GPU queue and skip the 10-task local concurrency limit**, so you can launch a dozen parallel video segments across multiple online hosts at once. On low-VRAM laptops without local plugins installed, newly created nodes turn this cloud switch on automatically.

## Quickstart for requesters (borrowing compute)

1. Turn on the **☁ Cloud** switch on any supported canvas node, or open **Compute → Rent** from the top-right to choose **Auto match** (prefers idle nodes and falls back to the shortest queue) or **Manual pick**, plus your price ceiling and confirmation threshold (prompts before orders over `20` W coins by default).
2. Browse live hosts under **Compute → Market** — filter by model, inspect available VRAM and completion history, see the exact price effective for your account, and **star** favorite hosts for priority matching.
3. Click **▶** on your node as usual. You'll see the itemized cost breakdown first, and outputs are verified automatically on your machine before landing on your canvas.

## Quickstart for providers (sharing your GPU)

1. Install the plugins you want to share under **Plugins**.
2. Open **Compute → Share** at the top-right and pick a mode:
   - **Off**: Stops taking remote jobs.
   - **Auto while idle**: Accepts jobs only when your PC is idle and GPU usage is low, gracefully draining new jobs the moment you move your mouse.
   - **Always on**: Ready to accept incoming jobs continuously.
3. Configure pricing and access: **your own devices on the same account always run for 0 coins**. You can limit rules to friend whitelists (such as 0 coins for friends) or publish to the open market using the calibrated 2-decimal default pricing or one-click free presets. Set your light-queue cap and watch active status from the compact bottom-left provider widget (which appears automatically while sharing and hides when stopped).

## MiniMax-H3 workflow & `1080p` opt-in controls

Because different H3 workflows and resolutions carry vastly different compute loads (built-in flows complete cleanly at `1080p` on 24 GB GPUs, whereas heavy LoRA-patched community workflows take more than twice as long per step), **providers control `1080p` and per-workflow access directly inside the MiniMax-H3 card**:

- Toggle **Allow remote `1080p` (`1920×1088`) jobs** (off by default at the workflow level unless opted in).
- Use the **workflow filter dropdown** (`All / Ready weights / Built-in / Community`) and check **Accept jobs** and **Allow 1080p** per workflow. Built-in `R2V` and `FL2VA` are marked recommended for `1080p` by default, while heavy community LoRA workflows require explicit opt-in.

## GPU memory viewer, history & scroll stability

- **Read-only GPU VRAM process list**: Under **Compute → Share → Local GPU & status**, expand the process viewer to inspect every running program and PID using GPU memory (read-only).
- **Persistent Share & Rent history**: Both Share and Rent tabs include a dedicated **History** sidebar item recording past jobs, runtimes, and W coin movements.
- **No scroll jump on edits**: Adjusting prices, rules, or checkboxes keeps your exact scroll position and focus in place.

## Privacy, NAT relay fees & cancellation rules

- **End-to-end encryption & privacy**: The coordination server never reads or moderates your prompts, reference media, or outputs. However, the provider's GPU must decrypt your job locally to render it, so **never send confidential or private files to unknown public nodes** (use your own devices or local execution instead). Provider jobs run inside disposable per-job sandbox folders that are shredded as soon as the job finishes.
- **Peer-to-peer first & fallback relay fee**: Jobs connect directly over encrypted WebRTC peer-to-peer whenever possible (0 relay fee). Only when strict NAT traversal fails on both ends does traffic fall back to an encrypted relay, billed transparently at **`0.5` W coins per `10 MB` of round-trip encrypted traffic**. Under **Rent**, you can choose **Ask before relaying / Auto relay / P2P only (deny relay)**.
- **Closed-loop W coins**: W coins earned from sharing go into your account balance for MTNode Relay AI models, renting other GPUs, or tipping creators in Workshop. They **cannot be withdrawn or exchanged for cash**.
- **Cancellation & 15-minute timeout**:
  - **Provider cancels or stops service**: The requester receives an immediate notification and a **100% refund**, and the cancellation is recorded as a failure on the provider's stats.
  - **Requester cancels within 15 minutes**: A warning dialog confirms that coins spent on running compute are non-refundable, and the escrowed coins settle to the provider.
  - **Job runs over 15 minutes**: The requester can cancel losslessly for a **100% refund**.
