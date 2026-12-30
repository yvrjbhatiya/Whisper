import test from "node:test";
import assert from "node:assert/strict";
import {mountArchives} from "../../../backend/tests/integration/mlsArchive.mjs";
import {createSnapshot,openSnapshot} from "./recovery.js";

function collection() {
  let docs = [];
  const match = query => doc => Object.entries(query).every(([key,value]) =>
    value?.$gt ? doc[key] > value.$gt : value?.$gte ? doc[key] >= value.$gte :
      value?.$in ? value.$in.includes(doc[key]) : doc[key] === value);
  return {
    createIndex() {},
    insertOne:doc => docs.push(doc),
    findOne:query => docs.find(match(query)),
    find:query => docs.filter(match(query)),
    deleteOne:query => { docs = docs.filter(doc => !match(query)(doc)); },
    deleteMany:query => { docs = docs.filter(doc => !match(query)(doc)); },
    count:() => docs.length,
  };
}

test("archive handlers scope saved copies to the account and enforce expiration and explicit deletion",async () => {
  const room = "test", owner = "alice";
  const routes = {};
  const app = {put:(_,parser,fn) => routes.put = fn,delete:(_,fn) => routes.remove = fn,
    get:(path,fn) => routes[path.endsWith(":file") ? "file" : "get"] = fn};
  const backups = collection(), media = collection(), files = collection();
  const db = {collection:() => files,getClient:() => ({withSession:fn => fn({withTransaction:fn => fn()})})};
  const file = crypto.randomUUID();
  const bytes = Buffer.from([1,2,3]);
  media.insertOne({_id:file,room,epoch:2,bytes});
  const entries = [{text:"protected",userId:owner,timestamp:1}];
  const {archive,code,id} = await createSnapshot(owner,room,entries);
  await mountArchives({db,app,room,backups,media,allowed:() => true,inspect:() => {},floor:() => 2});
  const run = async (key,account=owner) => {
    const req = {owner:account,sender:account,params:{id,file},body:{archive,ids:[file]}};
    const result = {set() {return this;},type() {return this;},send(value) {this.value = value;},
      sendStatus(status) {this.status = status;}};
    await routes[key](req,result);
    return result;
  };
  assert.equal((await run("put")).status,201);
  media.deleteOne({_id:file});
  assert.equal((await run("get","other")).status,404);
  assert.equal((await run("file","other")).status,404);
  await run("remove","other");
  assert.deepEqual(await openSnapshot(owner,room,code,(await run("get")).value),entries);
  assert.deepEqual((await run("file")).value,bytes);
  backups.findOne({}).expiresAt = files.findOne({}).expiresAt = new Date(0);
  assert.equal((await run("get")).status,404);
  assert.equal((await run("file")).status,404);
  assert.equal((await run("remove")).status,204);
  assert.equal(files.count()+backups.count(),0);
});
