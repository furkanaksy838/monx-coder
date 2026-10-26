import { mkdir, writeFile } from "node:fs/promises";
import { createSapRepository } from "./sap-repository.ts";
import { sapResponse } from "./sap-transport.ts";
const repository = createSapRepository(process.env);
const result = await repository.search("*MINRA*", "CLAS/OC", AbortSignal.timeout(55000));
console.log(JSON.stringify({objects: result.objects.map(({name,type,description,uri})=>({name,type,description,uri}))}));
const handler = result.objects.filter((object) => /DATA_HANDLE.*DPC_EXT/i.test(object.name));
await mkdir("server/.data/inspection",{recursive:true});
for(const object of handler){
  const url = new URL(object.uri,process.env.SAP_ODATA_METADATA_URL);
  url.searchParams.set("sap-client",new URL(process.env.SAP_ODATA_METADATA_URL).searchParams.get("sap-client")||"100");
  const headers={Accept:"application/*",Authorization:`Basic ${Buffer.from(`${process.env.SAP_USER}:${process.env.SAP_PASSWORD}`).toString("base64")}`};
  const metadata=await sapResponse({...process.env,SAP_ODATA_METADATA_URL:url.href},headers,AbortSignal.timeout(30000));
  await writeFile("server/.data/inspection/handler-metadata.xml",metadata.text);
  console.log(JSON.stringify({metadataStatus:metadata.status,metadata:metadata.text.slice(0,5500)}));
  const workspace = await repository.open(object.uri,AbortSignal.timeout(55000));
  await writeFile(`server/.data/inspection/${object.name.replace(/[^A-Za-z0-9_]/g,"_")}.json`,JSON.stringify(workspace));
  console.log(JSON.stringify({read:object.name,files:workspace.files.map(file=>({path:file.path,characters:file.content.length}))}));
}
