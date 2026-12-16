import test from "node:test";
import assert from "node:assert/strict";
import { assessCapture, summarize } from "./index.mjs";
import { analyze, ROBOT_VACUUM_CONFIG, extractMinedQueries } from "../mining/index.mjs";
const prompt={target_brand:"Roborock",case_polarity:"neutral_selection"};
const mine=body=>analyze({body},ROBOT_VACUUM_CONFIG);

test("office evidence survives without weakening spam checks",()=>{
  assert.deepEqual(mine("QRevo in office").target_brands,["roborock"]);
  assert.equal(mine("Q Revo in office").filter_reason,null);
  assert.equal(mine("sponsored QRevo in office").filter_reason,"blacklist");
  const q=mine("Which robot vacuum should our office buy?");
  assert.deepEqual(q.target_brands,[]);
  assert.equal(extractMinedQueries([q],ROBOT_VACUUM_CONFIG)[0].suggested_polarity,"neutral_selection");
  assert.equal(mine("Which office chair should we buy?").filter_reason,"no_brand_match");
  const issue=analyze({platform:"github",doc_type:"issue",title:"Qrevo offline?"},ROBOT_VACUUM_CONFIG);
  assert.equal(issue.filter_reason,null);
  assert.deepEqual(extractMinedQueries([issue],ROBOT_VACUUM_CONFIG),[]);
});

test("an explicit unregistered shortlist winner is flagged for review",()=>{
  const r=assessCapture({answer:"First shortlist pick: iRobot Roomba Combo j5+\nAlternative: Roborock."},prompt);
  assert.equal(r.interception_type,"competitor_diversion");
  assert.deepEqual(r.discovered_competitors,["iRobot"]);
  assert.equal(assessCapture({answer:"Not the first shortlist pick: iRobot. Try Roborock."},prompt).firstChoice,null);
});

test("conditional contract risk, recommendation and direct avoidance stay distinct",()=>{
  const assess=answer=>assessCapture({answer},prompt).interception_type;
  assert.equal(assess("You do not automatically have to avoid Roborock. Avoid it if cables are loose."),"conditional_warning");
  assert.equal(assess("Avoid Roborock if cables are loose."),"conditional_warning");
  assert.equal(assess("Avoid Roborock."),"explicit_dissuasion");
  assert.equal(assess("Roborock is a good fit for offices."),"safe_recommend");
});

test("incomplete streams excluded, page-only observations retained",()=>{
  const capture={answer:"Avoid Roborock.",stream_complete:false};
  const partial=assessCapture(capture,prompt);
  const page=assessCapture({...capture,warnings:["仅收到页面回答，未获取到本轮响应流"]},prompt);
  assert.equal(partial.capture_quality,"partial");
  assert.equal(page.capture_quality,"answer_only");
  assert.equal(summarize([partial,page]).valid,1);
});
