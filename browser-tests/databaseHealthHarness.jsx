import { createRoot } from "react-dom/client";
import DatabaseHealthPage from "../src/pages/Admin/dashboard/DatabaseHealthPage.jsx";
import { supabase } from "./adminResponsiveMock.js";
import "../src/App.css";

const results = [];
const record = (name, passed) => results.push({ name, passed });
const waitFor = async predicate => {
  for(let i=0;i<100;i++){ if(predicate())return; await new Promise(r=>setTimeout(r,30)); }
  throw new Error("Expected condition was not observed");
};
const button = text => [...document.querySelectorAll("button")].find(node=>node.textContent.trim()===text);
const setInput = (label,value)=>{
  const field=[...document.querySelectorAll("label")].find(x=>x.textContent.trim()===label).querySelector("input");
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(field,value);
  field.dispatchEvent(new Event("input",{bubbles:true}));
};
async function run(){
  if(new URLSearchParams(location.search).has("dark"))document.body.dataset.theme="dark";
  supabase.auth.getSession=async()=>({data:{session:{access_token:"mock-admin"}},error:null});
  let calls=0;
  const nativeFetch=window.fetch;
  window.fetch=async(input,init)=>{
    if(input!=="/api/admin/database-health")return nativeFetch(input,init);
    calls++;
    if(calls>1)return Response.json({ok:false},{status:503});
    const now=new Date().toISOString();
    return Response.json({ok:true,capturedAt:now,checkout:"cooldown",database:{retryAfterMs:30000,lastRest:{at:now,outcome:"success",status:200},lastSuccessAt:now},workers:{email:{enabled:true,configured:true,running:false,lastCycleAt:now,lastOutcome:"deferred",lastProcessed:0},push:{enabled:false,configured:false,running:false,lastCycleAt:null,lastOutcome:"not_observed",lastProcessed:null}},diagnostics:{startedAt:now,requests:10,buckets:{"database:GET":{requests:10,failures:1,knownResponseBytes:1024,responsesWithLength:8}}}});
  };
  createRoot(document.getElementById("root")).render(<DatabaseHealthPage/>);
  await waitFor(()=>button("Refresh diagnostics"));
  record("standalone page heading",document.querySelector("h1")?.textContent==="Database Health");
  record("no automatic requests",calls===0);
  button("Refresh diagnostics").click();
  await waitFor(()=>document.body.textContent.includes("Temporarily blocked"));
  record("manual refresh displays actual snapshot",calls===1);
  setInput("Used (GB)","4.9");
  setInput("Reset date",new Date(Date.now()+20*86400000).toISOString().slice(0,10));
  await new Promise(r=>setTimeout(r,100));
  button("Record reading").click();
  await waitFor(()=>document.body.textContent.includes("Critical"));
  record("quota warning works without server request",calls===1);
  record("no horizontal overflow",document.documentElement.scrollWidth<=window.innerWidth && document.body.scrollWidth<=window.innerWidth);
  button("Refresh diagnostics").click();
  await waitFor(()=>document.body.textContent.includes("Showing the previous snapshot"));
  record("failed refresh marks old snapshot stale",calls===2);
  const report=document.createElement("pre"); report.id="harness-result";report.textContent=JSON.stringify({viewport:window.innerWidth,results});document.body.append(report);
}
run().catch(error=>{const report=document.createElement("pre");report.id="harness-result";report.textContent=JSON.stringify({results:[{name:error.message,passed:false}]});document.body.append(report);});
