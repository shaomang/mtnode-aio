import * as THREE from "./three.module.js";
import { GLTFLoader } from "./GLTFLoader.js";
import { OrbitControls } from "./OrbitControls.js";

window.MTThree = { THREE, GLTFLoader, OrbitControls };
window.dispatchEvent(new CustomEvent("mtnode:three-ready"));
