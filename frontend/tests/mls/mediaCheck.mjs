import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

export async function checkMedia({a,b,c,marker,server,android,enter,ready}) {
  await a.getByLabel("Message",{exact:true}).fill("");
  const png = Buffer.from(await a.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "blue";
    ctx.fillRect(0,0,64,64);
    return canvas.toDataURL().split(",")[1];
  }),"base64");
  const clip = (...args) => execFileSync("ffmpeg",["-v","error","-f","lavfi","-i",
    "color=c=blue:s=64x64:r=5:d=1",...args,"pipe:1"],{windowsHide:true});
  const wav = Buffer.alloc(1644);
  wav.write("RIFF"); wav.writeUInt32LE(wav.length-8,4); wav.write("WAVEfmt ",8);
  wav.writeUInt32LE(16,16); wav.writeUInt16LE(1,20); wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(8000,24); wav.writeUInt32LE(16000,28); wav.writeUInt16LE(2,32);
  wav.writeUInt16LE(16,34); wav.write("data",36); wav.writeUInt32LE(wav.length-44,40);
  const fixtures = [
    ["txt","text/plain",Buffer.from(marker+" document bytes"),"application/pdf"],
    ["png","image/png",png,"image/jpeg,image/png"],
    ["gif","image/gif",clip("-f","gif"),"image/gif"],
    ["wav","audio/wav",wav,"audio/"],
    ["webm","video/webm",clip("-c:v","libvpx","-f","webm"),"video/mp4"],
  ];
  for (const [suffix,mimeType,buffer,accept] of fixtures) {
    const name = marker+"."+suffix;
    const caption = marker+" caption "+suffix;
    const document = suffix === "txt";
    const before = await server.media.countDocuments();
    if (document) await a.context().setOffline(true);
    await a.locator('input[type=file][accept^="'+accept+'"]').first().setInputFiles({name,mimeType,buffer});
    if (suffix !== "wav") await a.getByLabel(/^(File|Media) caption$/).fill(caption);
    await a.getByRole("button",{name:/^Send( selected media)?$/}).click();
    const save = page => page.getByRole("button",{name:"Save "+name,exact:true});
    await save(a).waitFor({timeout:30000});
    if (document) {
      await a.reload();
      await enter(a);
      await ready(a);
      await save(a).waitFor();
      assert.equal(await server.media.countDocuments(),before);
      await a.context().setOffline(false);
    }
    await save(b).waitFor({timeout:45000});
    if (c) await save(c).waitFor();
    if (suffix !== "wav") await b.getByText(caption,{exact:true}).first().waitFor();
    const picture = !document && suffix !== "wav";
    assert.equal(await server.media.countDocuments(),before+(picture ? 2 : 1));
    if (document) {
      const record = await server.media.findOne({},{promoteBuffers:true});
      assert.equal(record.bytes.length,buffer.length);
      assert.ok(!record.bytes.equals(buffer));
      const url = server.origin+"/probe/media/"+record._id;
      assert.equal((await fetch(url)).status,401);
      if (!android) {
        const bad = Buffer.from(record.bytes);
        bad[0] ^= 1;
        await server.media.updateOne({_id:record._id},{$set:{bytes:bad}});
        let leaked = false;
        const listener = () => { leaked = true; };
        b.on("download",listener);
        const requested = b.waitForResponse(res => res.url() === url);
        await save(b).click();
        const download = await requested;
        assert.equal(download.status(),200);
        assert.ok((await download.body()).equals(bad));
        await b.getByText(/integrity check failed/).click();
        assert.ok(!leaked);
        b.off("download",listener);
        await server.media.updateOne({_id:record._id},{$set:{bytes:record.bytes}});
        console.log("PASS encrypted offline file queue, authorization and corrupt download rejection");
      }
    }
    if (document && c) {
      const incoming = c.waitForEvent("download");
      await save(c).click();
      assert.ok((await readFile(await (await incoming).path())).equals(buffer));
    }
    if (!android) {
      const download = b.waitForEvent("download");
      await save(b).click();
      assert.ok((await readFile(await (await download).path())).equals(buffer));
    }
    if (!document) {
      const container = save(b).locator("..");
      if (picture) {
        await container.getByRole("button",{name:"Open preview",exact:true}).scrollIntoViewIfNeeded();
        await container.locator("img[src]").waitFor({timeout:15000});
      }
      if (suffix === "png" && !android) await b.context().setOffline(true);
      if (suffix === "png" && android) await b.waitForFunction(() => navigator.onLine);
      await container.getByText("View",{exact:true}).click();
      const dialog = b.getByRole("dialog",{name:"Verified media"});
      await dialog.locator("img[src],video[src],audio[src]").waitFor();
      await dialog.getByText("Close preview").click();
      if (suffix === "png" && !android) await b.context().setOffline(false);
    }
    if (!android) {
      const docs = await server.media.find({},{promoteBuffers:true}).toArray();
      assert.ok(docs.every(doc => !doc.bytes.includes(buffer) && !doc.bytes.includes(marker)));
    }
    console.log("PASS encrypted attachment",mimeType,android ? "WebView receipt" : "byte comparison");
  }
}
