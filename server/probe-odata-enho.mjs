import { createODataClient } from "./odata-client.ts";
const call=createODataClient(process.env);
const list=await call("list_objects",{object_type:"ENHO",package:process.argv[2]||"*",maxrows:"40"},AbortSignal.timeout(55000));
console.log(JSON.stringify({rc:list.rc,objects:list.result}));
const objects=Array.isArray(list.result)?list.result:[];
for(const object of objects.slice(0,3)){
  const detail=await call("read_enho",{object_name:object.object_name},AbortSignal.timeout(55000));
  console.log(JSON.stringify({name:detail.result?.name,toolType:detail.result?.tool_type,hooks:detail.result?.hooks?.map(hook=>({fullName:hook.full_name,program:hook.programname,sourceCharacters:hook.source?.length}))}));
}
