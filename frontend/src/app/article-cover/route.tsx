import { ImageResponse } from "next/og";

// Build once for all reports without a cover.
export const dynamic = "force-static";

export function GET() {
  return new ImageResponse(
    <div style={{display:"flex",width:"100%",height:"100%",background:"linear-gradient(115deg,#091424,#142039 60%,#302456)",padding:70,color:"white",flexDirection:"column",justifyContent:"space-between"}}>
      <div style={{display:"flex",fontSize:31,letterSpacing:6,color:"#80ebff"}}>NIKKEARI.CC</div>
      <div style={{display:"flex",flexDirection:"column",fontWeight:700,fontSize:90,lineHeight:1.05}}>
        <div>NIKKE ARENA</div><div style={{color:"#bfb2ff"}}>ANALYZER</div>
      </div>
      <div style={{display:"flex",fontSize:26,letterSpacing:3,color:"#bfd6eb"}}>TOURNAMENT REPORTS   /   STRATEGY</div>
      <div style={{display:"flex",position:"absolute",right:78,bottom:180,alignItems:"flex-end"}}>
        {[68,155,111,224,288].map((height,i)=><div key={height} style={{height,width:40,marginLeft:16,background:i>2?"#ab95ff":"#55dcec",borderRadius:8}}/>)}
      </div>
    </div>, {width:1200,height:630});
}
