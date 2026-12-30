import { decryptPrivateAttachment, encryptPrivateAttachment } from "./privateAttachment.js";

self.onmessage = async ({ data }) => {
  try {
    if (data.descriptor) {
      const bytes = await decryptPrivateAttachment(data.blob, data.descriptor);
      self.postMessage({ bytes }, [bytes.buffer]);
    } else {
      self.postMessage(await encryptPrivateAttachment(data.blob));
    }
  } catch { self.postMessage({ failed: true }); }
};
