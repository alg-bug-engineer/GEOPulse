import projects from "../config/open-projects.json" with {type:"json"};
import {app} from "../server/index.mjs";
import {fetchSource} from "../mining/index.mjs";
import {mkdirSync,writeFileSync} from "node:fs";

process.umask(0o077);
mkdirSync(".data",{recursive:true});
const lab=app({path:".data/open-projects.sqlite"});
const audit=[];
try {
  for(const {name,query} of projects){
    try {
      const {docs}=await fetchSource({source:"github",query,limit:20});
      const stats=lab.lib.ingest("robot_vacuum",docs);
      const byId=new Map(lab.lib.docs("robot_vacuum").map(d=>[d.native_id,d]));
      const issues=docs.map(d=>{
        const item=byId.get(d.native_id);
        return {url:d.source_url,brands:item?.target_brands,filter:item ? item.filter_reason : "duplicate"};
      });
      audit.push({name,query,at:new Date().toISOString(),stats,issues});
      console.log(name,stats);
    } catch(error){
      console.error(name,error.message);
      process.exitCode=1;
    }
  }
  writeFileSync(".data/open-projects-audit.json",JSON.stringify(audit,null,2));
} finally {await lab.close();}
