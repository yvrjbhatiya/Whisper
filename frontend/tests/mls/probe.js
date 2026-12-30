import { device } from "./device.js";
window.openProbe = async params => { window.probe = await device(params); };
