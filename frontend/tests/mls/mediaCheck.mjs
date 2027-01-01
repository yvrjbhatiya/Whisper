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
    const picture = !document && suffix !== "wav";
    const requests = [];
    const track = req => {
      if (req.method() === "GET" && req.url().includes("/probe/media/")) requests.push(req.url());
    };
    if (picture) b.on("request",track);
    const sentReads = [];
    const trackSender = req => {
      if (req.method() === "GET" && req.url().includes("/probe/media/")) sentReads.push(req.url());
    };
    if (picture) a.on("request",trackSender);
    if (document) await a.context().setOffline(true);
    const file = {name,mimeType,buffer};
    if (suffix === "png" || suffix === "webm") {
      await a.getByRole("button",{name:"Open attachments"}).click();
      const chooser = a.waitForEvent("filechooser");
      await a.getByRole("button",{name:suffix === "png" ? "Gallery" : "Video",exact:true}).click();
      const picker = await chooser;
      assert.ok(await picker.element().evaluate((el,mime) => el.multiple && el.accept.includes(mime),mimeType));
      await a.evaluate(() => window.roomEvents.dispatchEvent(new Event("suspend")));
      await a.getByLabel("Message",{exact:true}).waitFor({state:"detached"});
      assert.equal(await picker.element().evaluate(el => el.isConnected),true);
      if (suffix === "png") await picker.setFiles(file);
      assert.equal(await a.getByLabel("Media preview").count(),0);
      await a.evaluate(() => window.dispatchEvent(new Event("online")));
      await ready(a);
      if (suffix === "webm") await picker.setFiles(file);
      await a.getByLabel(/^(File|Media) caption$/).waitFor();
      assert.equal(await server.media.countDocuments(),before);
      console.log("PASS picker result",suffix === "png" ? "before" : "after","MLS resume, no automatic upload");
    } else {
      await a.locator('input[type=file][accept^="'+accept+'"]').first().setInputFiles(file);
    }
    if (suffix !== "wav") await a.getByLabel(/^(File|Media) caption$/).fill(caption);
    if (suffix === "png" && !android) await a.context().setOffline(true);
    await a.getByRole("button",{name:/^Send( selected media)?$/}).click();
    const save = page => page.getByRole("button",{name:"Save "+name,exact:true});
    const visual = page => page.locator(".message-visual").filter({has:suffix==="gif" ? page.getByLabel(name,{exact:true}) : page.getByAltText(name,{exact:true})});
    const item = page => picture ? visual(page) : document ? save(page) : page.getByRole("button",{name:"Play voice message",exact:true});
    await item(a).waitFor({timeout:30000});
    if (picture) assert.equal(await visual(a).getByLabel("Download image").count(),0);
    if (picture) {
      if (suffix !== "gif") await visual(a).locator("img").evaluate(img=>img.decode());
      else {
        await visual(a).locator("canvas").waitFor();
        assert.equal(await visual(a).getByRole("button",{name:"Pause GIF"}).count(),0);
      }
      assert.equal(sentReads.length,0,"sender can display the local encrypted copy");
      a.off("request",trackSender);
    }
    if (suffix === "png" && !android) {
      assert.equal(await server.media.countDocuments(),before);
      await a.context().setOffline(false);
    }
    if (document) {
      await a.reload();
      await enter(a);
      await ready(a);
      await save(a).waitFor();
      assert.equal(await server.media.countDocuments(),before);
      await a.context().setOffline(false);
    }
    await item(b).waitFor({timeout:45000});
    if (c) await item(c).waitFor();
    if (suffix !== "wav") await b.getByText(caption,{exact:true}).first().waitFor();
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
    if (!android && document) {
      const download = b.waitForEvent("download");
      await save(b).click();
      assert.ok((await readFile(await (await download).path())).equals(buffer));
    }
    if (document) {
      await b.locator(".message-bubble--file .message-file-card").filter({has:save(b)}).waitFor();
    } else if (!picture) {
      assert.equal(await save(b).count(),0);
      await item(b).click();
      await item(b).waitFor();
    } else {
      const container = visual(b);
      if (suffix === "png") {
        assert.equal(requests.length,1,"only thumbnail fetched before tap");
        await container.getByRole("button",{name:"Download image"}).click();
        await container.getByRole("button",{name:"Open preview"}).waitFor();
        assert.equal(requests.length,2,"one full download");
      }
      if (suffix === "gif") {
        assert.equal(await container.getByLabel("Download image").count(),0);
        assert.ok(await container.evaluate(node=>node.closest(".message-bubble--transparent") !== null));
      }
      b.off("request",track);
      assert.ok(await container.evaluate(node=>node.matches(".message-bubble--media > .message-visual")));
      await container.getByRole("button",{name:"Open preview",exact:true}).scrollIntoViewIfNeeded();
      await container.locator("img[src],canvas").waitFor({timeout:15000});
      if (suffix === "png" && !android) await b.context().setOffline(true);
      if (suffix === "png" && android) await b.waitForFunction(() => navigator.onLine);
      await container.getByRole("button",{name:"Open preview",exact:true}).click();
      const gif = suffix === "gif";
      const dialog = b.getByRole("dialog",{name:gif ? "GIF preview" : "Verified media"});
      await dialog.locator("img[src],video[src],audio[src],canvas").first().waitFor();
      if (!android) {
        const download = b.waitForEvent("download");
        await (gif ? dialog.getByRole("button",{name:"Save GIF"}) : save(b)).click();
        assert.ok((await readFile(await (await download).path())).equals(buffer));
      }
      if (gif) await dialog.getByRole("button",{name:"Close GIF preview"}).click();
      else await dialog.getByText("Close preview").click();
      if (suffix === "png" && !android) await b.context().setOffline(false);
    }
    if (!android) {
      const bubble = item(a).locator("xpath=ancestor::*[@data-message-bubble][1]");
      await bubble.press("Space");
      await a.getByRole("button",{name:"Edit caption"}).click();
      const composer = a.getByPlaceholder("Add a caption");
      assert.equal(await composer.inputValue(),suffix==="wav" ? "" : caption);
      await composer.fill(caption+" revised");
      await a.getByRole("button",{name:"Save edit",exact:true}).click();
      await b.getByText(caption+" revised",{exact:true}).waitFor();
      assert.equal(await server.media.countDocuments(),before+(picture ? 2 : 1));
      const docs = await server.media.find({},{promoteBuffers:true}).toArray();
      assert.ok(docs.every(doc => !doc.bytes.includes(buffer) && !doc.bytes.includes(marker)));
    }
    console.log("PASS encrypted attachment",mimeType,android ? "WebView receipt" : "caption edit and original retained");
  }
}
