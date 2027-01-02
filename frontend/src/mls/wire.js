import {
  bytesToBase64, base64ToBytes, encode, mlsMessageEncoder, mlsMessageDecoder,
  protocolVersions, wireformats, contentTypes, defaultCredentialTypes, ciphersuites,
} from "ts-mls";

export const suiteName = "MLS_128_DHKEMP256_AES128GCM_SHA256_P256";
export const utf8 = value => new TextEncoder().encode(value);
export const text = bytes => new TextDecoder("utf-8", { fatal:true }).decode(bytes);
export const pack = message => bytesToBase64(encode(mlsMessageEncoder, message));
export const validId = id => typeof id === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);

export function readFrame(wire, format) {
  if (typeof wire !== "string" || !wire.length || wire.length > (format === wireformats.mls_welcome || format === wireformats.mls_group_info ? 98304 : 32768)) throw new Error("Invalid wire size");
  const bytes = base64ToBytes(wire);
  const result = mlsMessageDecoder(bytes, 0);
  if (!result || result[1] !== bytes.length || result[0].version !== protocolVersions.mls10 ||
      result[0].wireformat !== format || bytesToBase64(bytes) !== wire) throw new Error("Invalid MLS frame");
  return result[0];
}

export function identity(leaf) {
  if (leaf.credential.credentialType !== defaultCredentialTypes.basic) throw new Error("Unexpected credential");
  return text(leaf.credential.identity);
}

export function validateFrame(kind, wire, room, sender, id, {epoch=1, recipients=1} = {}) {
  if (kind === "package") {
    const { keyPackage } = readFrame(wire, wireformats.mls_key_package);
    if (identity(keyPackage.leafNode) !== sender || keyPackage.cipherSuite !== ciphersuites[suiteName]) throw new Error("Incorrect identity");
    return;
  }
  if (kind === "welcome") {
    const { welcome } = readFrame(wire, wireformats.mls_welcome);
    if (welcome.cipherSuite !== ciphersuites[suiteName] || welcome.secrets.length !== recipients) throw new Error("Unexpected welcome");
    return;
  }
  const frame = readFrame(wire, wireformats.mls_private_message);
  const body = frame.privateMessage;
  const type = kind === "application" ? contentTypes.application : contentTypes.commit;
  if (!["application","remove","add","revoke","refresh"].includes(kind) || !validId(id) || text(body.groupId) !== room || body.epoch !== BigInt(epoch) ||
      body.contentType !== type || text(body.authenticatedData) !== id || !body.ciphertext.length)
    throw new Error("Invalid encrypted envelope");
  return frame;
}
