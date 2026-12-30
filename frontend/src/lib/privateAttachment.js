import { Attachment, EncryptedAttachment, initAsync } from "@matrix-org/matrix-sdk-crypto-wasm";

// The descriptor belongs inside an authenticated room event, never in an upload.
export async function encryptPrivateAttachment(file) {
  if (!(file instanceof Blob) || !file.size || file.size > 3 * 1024 * 1024) {
    throw new RangeError("Private attachments must be between 1 byte and 3 MB.");
  }
  await initAsync();
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const attachment = Attachment.encrypt(bytes);
    try {
      return {
        ciphertext: new Blob([attachment.encryptedData], { type: "application/octet-stream" }),
        descriptor: attachment.mediaEncryptionInfo,
      };
    } finally {
      attachment.free();
    }
  } finally {
    bytes.fill(0);
  }
}

export async function decryptPrivateAttachment(ciphertext, authenticatedDescriptor) {
  if (!(ciphertext instanceof Blob) || !ciphertext.size || ciphertext.size > 3 * 1024 * 1024) {
    throw new RangeError("Invalid private attachment size.");
  }
  await initAsync();
  const attachment = new EncryptedAttachment(new Uint8Array(await ciphertext.arrayBuffer()), authenticatedDescriptor);
  try {
    return Attachment.decrypt(attachment);
  } finally {
    attachment.free();
  }
}
