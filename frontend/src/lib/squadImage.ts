import type { Squad } from "./squadBuilder";
import { EMPTY_SLOT, positions } from "./squadBuilder";
import { getCharIconUrl } from "@/utils/charIcon";

export type Unit = {id: number; name: string; template_filename?: string; is_template_available?: boolean; icon_url?: string};

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

async function portrait(unit?: Unit) {
  const src = getCharIconUrl(unit);
  if (!src || new URL(src, location.href).origin !== location.origin) return;
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = src;
  try { await img.decode(); return img; } catch { return; }
}

// Render on the current device. Never include bookmark notes or folder names.
export async function downloadSquad(squad: Squad, catalog: Map<number, Unit>, season:string,
    metrics:(import("./squadAuto").Metric|undefined)[]) {
  const counts = positions(squad.rows);
  const images = new Map(await Promise.all([...counts.keys()].map(async id =>
    [id, await portrait(catalog.get(id))] as const)));
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 1280;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  function rect(x:number,y:number,w:number,h:number,r:number,color:string) {
    ctx.beginPath();ctx.roundRect(x,y,w,h,r);ctx.fillStyle=color;ctx.fill();
  }
  function label(text:string, x:number, y:number, size:number, color:string, width:number, middle=false) {
    ctx.font = "bold " + size + "px system-ui, sans-serif";
    ctx.textAlign = middle ? "center" : "left";
    ctx.fillStyle = color;
    ctx.fillText(text,x,y,width);
  }
  rect(0,0,1200,1280,0,"#0b1223");
  rect(0,0,1200,9,0,"#9c89ff");
  label("///   NIKKE ARENA ANALYZER",46,65,28,"#8de5ff",560);
  label("SQUAD BUILDER",864,65,28,"#c3b5ff",295);
  label(squad.name,45,131,42,"#f2f7ff",690);
  label(season,765,129,26,"#b5c9e0",390);
  squad.rows.forEach((row,i)=>{
    const y=163+i*214;
    rect(36,y,1128,200,22,"#19243b");
    label("0"+(i+1),101,y+71,44,"#bbaaff",90,true);
    const card=metrics[i];
    if(card?.total_matches){
      label((100*card.win_count/card.total_matches).toFixed(1)+"%",101,y+121,29,"#68ecd2",117,true);
      label(card.win_count+"W "+(card.total_matches-card.win_count)+"L",101,y+155,18,"#b5c9e0",116,true);
    }
    row.forEach((id,j)=>{
      const x=271+195*j;
      const img=images.get(id);
      const conflict=(counts.get(id)?.length??0)>1;
      rect(x-74,y+10,148,148,16,conflict?"#ff7488":"#293957");
      if (img) {
        ctx.save();ctx.beginPath();ctx.roundRect(x-69,y+15,138,138,12);ctx.clip();
        const s=Math.min(img.naturalWidth,img.naturalHeight);
        ctx.drawImage(img,(img.naturalWidth-s)/2,(img.naturalHeight-s)/2,s,s,x-69,y+15,138,138);
        ctx.restore();
      } else label(id===EMPTY_SLOT?"—":(catalog.get(id)?.name??String(id)).slice(0,3),x,y+94,33,"#a6bddb",132,true);
      if (id!==EMPTY_SLOT) label(catalog.get(id)?.name??String(id),x,y+187,21,conflict?"#ff98a8":"#f0f6ff",186,true);
    });
  });
  label("nikkeari.cc",48,1260,20,"#b5c9e0",250);
  label("WIN RATE   /   ALL POSITIONS & PHASES",712,1260,19,"#b5c9e0",435);
  const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,"image/png"));
  if (!blob) throw new Error("Image unavailable");
  downloadBlob(blob,"nikkeari-squad.png");
}
