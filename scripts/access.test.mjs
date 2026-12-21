import {test} from "node:test";
import assert from "node:assert/strict";
import { allowed } from "../frontend/server/access.ts";

test("only explicitly authorized stable Google subjects get access",()=>{
 assert.equal(allowed(undefined,"111,222"),false);
 assert.equal(allowed("111",""),false);
 assert.equal(allowed("111","111,222,333"),false);
 assert.equal(allowed("111","111,invalid"),false);
 assert.equal(allowed("111","111, 222"),true);
 assert.equal(allowed("222","111, 222"),true);
 assert.equal(allowed("333","111,222"),false);
 assert.equal(allowed("111","222"),false);
});
