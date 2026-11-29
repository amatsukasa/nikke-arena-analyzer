const fs = require("node:fs");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
// Playwright is an optional offline validation tool, outside runtime dependencies.
const {chromium} = require(process.env.PLAYWRIGHT_CORE_PATH || "playwright-core");
const [, , output, folder, wrongImage] = process.argv;
if (!output || !folder) throw new Error("Provide the built experiment directory and the 40-image sample directory.");
const root = path.resolve(output);
const relative = path.relative(path.resolve(__dirname, "../.."), root);
if (!relative.startsWith(".." + path.sep) && !path.isAbsolute(relative)) {
  throw new Error("Write private reports outside the repository.");
}
const samples = fs.readdirSync(folder).filter(p => p.toLowerCase().endsWith(".png")).sort().map(p => path.join(folder,p));
if (samples.length !== 40) throw new Error("Expected exactly 40 timestamp-ordered images.");
(async () => {
 const browser = await chromium.launch({
   executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
   headless:true, args:["--disable-background-networking","--disable-sync","--no-first-run"],
 });
 try {
  const page=await browser.newPage();
  await page.route(/^https?:/, route => route.abort());
  const cdp=await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  await page.goto(pathToFileURL(path.join(root,"index.html")).href);
  await page.locator('input[type=file]').setInputFiles(samples);
  await page.evaluate(()=>{const test=document.createElement("input");test.type="file";test.id="wrong-image";document.body.append(test)});
  if (wrongImage) await page.locator("#wrong-image").setInputFiles(wrongImage);
  const result = await page.evaluate(async () => {
   const e=window.deckBatchExperiment;
   const profile=e.BULK_DECK_PROFILE;
   if (!e.validProfile(profile)) throw new Error("Invalid profile");
   const files=Array.from(document.querySelector("input").files);
   const start=performance.now();
   const frames=[];
   let maxHeap=0;
   for (const [id,file] of files.entries()) {
    frames.push(await e.scanDeckFile(file,id,profile));
    maxHeap=Math.max(maxHeap,performance.memory?.usedJSHeapSize ?? 0);
   }
   const msScan=performance.now()-start;
   const startPairs=performance.now();
   const pairs=e.compareFrames(frames,true);
   const msPairs=performance.now()-startPairs;
   const truth=Object.fromEntries(frames.map(frame=>[frame.index,{
      commander:String(Math.floor(frame.index/5)),round:frame.index%5+1,
   }]));
   const training=Object.fromEntries(Object.entries(truth).filter(([,a])=>Number(a.commander)%2===0));
   const holdout=Object.fromEntries(Object.entries(truth).filter(([,a])=>Number(a.commander)%2!==0));
   const trained=e.calibrate(pairs,training);
   const grouped=e.groupFrames(frames,pairs,trained);
   const summary=(labels)=>Object.fromEntries(e.REGIONS.map(region=>[region,Object.fromEntries(
    ["edges","ncc","pixel"].map(metric=>{
     const same=[], different=[];
     for(const pair of pairs) {
      const a=labels[pair.first],b=labels[pair.second],value=pair.regions[region][metric];
      if(!a||!b||value==null)continue;
      (a.commander===b.commander?same:different).push(value);
     }
     const describe=values=>values.length ? {n:values.length,min:Math.min(...values),
       median:values.sort((a,b)=>a-b)[Math.floor(values.length/2)],max:Math.max(...values)}:null;
     return [metric,{same:describe(same),different:describe(different)}];
    }))]));
   const accuracy=(g)=>g.groups.reduce((result,row)=>{
    const valid=row.every((id,round)=>id!=null&&truth[id].commander===truth[row[0]].commander&&truth[id].round===round+1);
    if(valid)result.complete++;
    row.forEach((id,round)=>{
      if(id==null)return;
      if(truth[id].commander===truth[row[0]].commander&&truth[id].round===round+1)result.correct++;
      else result.wrong++;
    });
    return result;
   },{correct:0,wrong:0,complete:0});
   // Permute the same inputs independently of the order used to check the labels.
   const shuffled=[];
   for(let seed=1;seed<=5;seed++){
    let state=seed; const perm=frames.slice();
    for(let i=perm.length-1;i;i--){
     state=(Math.imul(state,1664525)+1013904223)>>>0;
     const j=state%(i+1);
     [perm[i],perm[j]]=[perm[j],perm[i]];
    }
    shuffled.push(accuracy(e.groupFrames(perm,pairs,trained)));
   }
   const scenarios={};
   function scenario(name, input) {
      const g=e.groupFrames(input,e.compareFrames(input),trained);
      scenarios[name]={files:input.length,validCount:input.length===40,rounds:g.counts,
        duplicates:g.duplicates,complete:g.groups.filter(row=>row.every(id=>id!=null)).length,
        review:Object.values(g.reviews)};
   }
   const replace=(target,patch)=>frames.map(f=>f.index===target?{...f,...patch,index:target}:f);
   scenario("39",frames.slice(0,-1));
   scenario("41",[...frames,{...frames.at(-1),index:40,digest:"extra-reshoot"}]);
   scenario("exactDuplicate",replace(2,{...frames[1]}));
   scenario("sameRoundReshootAndMissing03",replace(2,{...frames[1],digest:"different-file-same-round"}));
   scenario("sameTitleAndUnion",frames.map(f=>({...f,features:{...f.features,title:frames[0].features.title,union:frames[0].features.union}})));
   scenario("ambiguousName",frames.map(f=>f.index>=5&&f.index<10?{...f,features:{...f.features,commander:frames[0].features.commander}}:f));
   scenario("noUnion",frames.map(f=>({...f,features:{...f.features,union:undefined}})));
   const wrongFile=document.querySelector("#wrong-image").files[0];
   if(wrongFile) scenario("nonDeckImage",replace(2,await e.scanDeckFile(wrongFile,2,profile)));
   const unknown=e.makeFeature(Uint8ClampedArray.from({length:88*24*4},(_,i)=>
     i%4===3?255:((Math.imul(i,2654435761)>>>24)&255)),88,24);
   scenario("foreignCommanderSimulated",replace(2,{digest:"foreign",features:{...frames[2].features,commander:unknown}}));
   scenario("sameCommanderDifferentTournamentIndistinguishable",replace(2,{digest:"different-tournament"}));
   const resized=[];
   for (const f of frames) {
     const b=await createImageBitmap(files[f.index]); const c=document.createElement("canvas");
     c.width=900;c.height=Math.round(b.height*900/b.width);
     c.getContext("2d").drawImage(b,0,0,c.width,c.height); b.close();
     const blob=await new Promise(resolve=>c.toBlob(resolve,"image/jpeg",.92));
     c.width=c.height=0;
     resized.push(await e.scanDeckFile(new File([blob],"scaled.jpg",{type:"image/jpeg"}),f.index,profile));
   }
   scenario("sameCaptureDownscaledJpeg",resized);
   const toData = blob => new Promise(resolve=>{const reader=new FileReader(); reader.onload=()=>resolve(reader.result);reader.readAsDataURL(blob);});
   const previews=[];
   for(const f of frames) {
     const image=await createImageBitmap(f.preview);
     previews.push({id:f.index+1,w:image.width,h:image.height,src:await toData(f.preview),boxes:f.annotations});
     image.close();
   }
   return {profile,trained,grouped,accuracy:accuracy(grouped),shuffled,scenarios,previews,
      counts:{panel:frames.filter(f=>f.panel).length,round:frames.filter(f=>f.round===truth[f.index].round).length},
      msScan,msPairs,maxHeap,previewBytes:frames.reduce((a,f)=>a+(f.preview?.size??0),0),
      frames:frames.map(f=>({index:f.index,panel:f.panel,round:f.round,issues:f.issues,annotations:f.annotations})),
      pairStats:{all:summary(truth),training:summary(training),holdout:summary(holdout)},pairs};
  });
  const perf=(await cdp.send("Performance.getMetrics")).metrics.filter(m=>["TaskDuration","ScriptDuration","JSHeapUsedSize","JSHeapTotalSize"].includes(m.name));
  fs.writeFileSync(path.join(root,"report.json"),JSON.stringify({...result,pairs:undefined,previews:undefined,perf},null,2));
  const review='<html lang="ja"><meta charset="utf-8"><title>編成画像の切り出し比較</title><style>body{font:16px system-ui;background:#151926;color:#f8fafc;margin:24px}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(350px,1fr));gap:24px}section{border:1px solid #586580;padding:12px}svg{width:100%}figure{margin:4px}figure svg{max-height:66px}</style><h1>確認用モーダル・比較ROI（ローカル専用）</h1><main>'+
    result.previews.map(({id,w,h,src,boxes})=>{
      const parsed=Object.entries(boxes).map(([key,box])=>[key,box.map((r,i)=>r*(i%2===0?w:h))]);
      const image='<image href="'+src+'" width="'+w+'" height="'+h+'"/>';
      const blocks=parsed.map(([key,[x,y,width,height]],i)=>'<rect x="'+x+'" y="'+y+'" width="'+width+'" height="'+height+'" fill="none" stroke="'+["#1effbd","#ffcc73","#f175bb"][i]+'" stroke-width="2"/>');
      return '<section><h2>画像 '+id+' · ROUND '+result.frames[id-1].round+'</h2><svg viewBox="0 0 '+w+' '+h+'">'+image+blocks.join("")+'</svg>'+
        parsed.map(([key,box])=>'<figure><figcaption>'+key+'</figcaption><svg viewBox="'+box.join(" ")+'">'+image+'</svg></figure>').join("")+'</section>';
    }).join("")+'</main>';
  fs.writeFileSync(path.join(root,"review.html"),review);
  fs.writeFileSync(path.join(root,"similarities.json"),JSON.stringify(result.pairs,null,2));
  console.log(JSON.stringify({...result,frames:undefined,pairs:undefined,previews:undefined,pairStats:{
    training:result.pairStats.training.commander,holdout:result.pairStats.holdout.commander
  }},null,2));
 }finally{await browser.close();}
})().catch(e=>{console.error(e.name+": "+e.message.split("\n")[0]);process.exitCode=1;});
