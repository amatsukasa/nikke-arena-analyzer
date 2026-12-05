import type { MatchEditorRound, MatchSide } from "../lib/matchRegistration";

export default function MatchRoundRow({round,label,leftWin,rightWin,unknown,busy,onChange}: {
  round:MatchEditorRound;label:string;leftWin:string;rightWin:string;unknown:string;busy?:boolean;
  onChange?:(side:MatchSide|null)=>void;
}) {
  const choice=(side:MatchSide)=>!round.winner ? "–" : round.winner===side ? "WIN" : "LOSE";
  const tone=(side:MatchSide)=>!round.winner ? "text-quiet" : round.winner===side
    ? "bg-info-surface text-info-emphasis" : "bg-danger-surface/60 text-danger-bright";
  return <div className="grid grid-cols-[2rem_3rem_minmax(0,1fr)_3rem] items-center gap-2 rounded-lg bg-surface-raised/70 p-3 text-center sm:grid-cols-[3rem_1fr_1.5fr_1fr]">
    <b>R{round.roundNumber}</b>
    <span className={`rounded-md px-1 py-1 text-xs font-black tracking-wide ${tone("left")}`}>{choice("left")}</span>
    {onChange ? <select aria-label={label} disabled={busy} value={round.winner??""}
      onChange={event=>onChange(event.target.value==="left" || event.target.value==="right" ? event.target.value : null)}
      className="theme-field w-full min-w-0 rounded-md p-2 text-xs">
      <option value="">{unknown}</option><option value="left">{leftWin}</option><option value="right">{rightWin}</option>
    </select> : <span className="min-w-0 break-words text-xs text-muted">{round.winner==="left"?leftWin:round.winner==="right"?rightWin:unknown}</span>}
    <span className={`rounded-md px-1 py-1 text-xs font-black tracking-wide ${tone("right")}`}>{choice("right")}</span>
  </div>;
}
