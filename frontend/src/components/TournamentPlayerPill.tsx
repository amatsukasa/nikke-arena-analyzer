"use client";

import CommanderAvatarImage from "@/components/CommanderAvatarImage";
import { User } from "lucide-react";

interface Props {
  name: string;
  wide?: boolean;
  registered?: boolean;
  registrationLabel?: string;
  registrationRequired?: boolean;
  eyebrow: string;
  iconUrl?: string | null;
  align?: "left" | "right" | "center";
  scale?: number;
  winner?: boolean;
  selected?: boolean;
  disabled?: boolean;
  onClick?: () => void;
}

export default function TournamentPlayerPill({ name, wide=false, registered=false, registrationLabel, registrationRequired=false, eyebrow, iconUrl, align="left", scale=1, winner=false, selected=false, disabled=false, onClick }: Props) {
  return <div className="relative"><button type="button" aria-pressed={selected} disabled={disabled} onClick={event=>{event.stopPropagation();onClick?.();}} className={`flex items-center gap-2 rounded-full border bg-surface/90 p-1.5 backdrop-blur-md transition-all ${disabled?"cursor-default":"cursor-pointer hover:border-blue-400 hover:bg-surface-raised"} ${registrationRequired?"border-warning ring-2 ring-warning/50":winner?"relative z-30 border-amber-400 shadow-[0_0_15px_rgba(251,191,36,0.4)]":selected?"relative z-30 border-blue-400 shadow-[0_0_14px_rgba(96,165,250,0.45)]":registered?"border-emerald-400 bg-success-surface/60":"border-line-strong/50"} ${align==="right"?"flex-row-reverse":""}`} style={{transform:`scale(${scale})`}}>
    <span className={`relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 bg-surface-raised ${winner?"border-amber-400":"border-line"}`}>{iconUrl?<CommanderAvatarImage src={iconUrl} alt={`${name}のPlayer画像`} className="h-full w-full object-cover"/>:<User size={20} className="text-quiet"/>}</span>
    <span className={`flex ${wide?"min-w-[8rem] max-w-[12rem]":"min-w-[80px] max-w-[100px]"} flex-col justify-center px-2 ${align==="right"?"items-end text-right":"items-start text-left"}`}><span className="text-[10px] font-bold tracking-wider text-subtle">{eyebrow}</span><span className={`w-full truncate text-xs font-black ${winner?"text-warning":"text-content-soft"}`}>{name}</span></span>
  </button>{registrationLabel&&<span className={`absolute left-1/2 -translate-x-1/2 whitespace-nowrap font-bold ${registrationRequired?"rounded bg-warning-surface px-1.5 text-xs text-warning-emphasis":registered?"text-[8px] text-success":"text-[8px] text-quiet"}`}>{registrationLabel}</span>}</div>;
}
