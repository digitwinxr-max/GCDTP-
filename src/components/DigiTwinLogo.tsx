import React from 'react';
import { DIGITWIN_LOGO_URL } from '../data/gcdtpData';

interface DigiTwinLogoProps {
  layout?: 'horizontal' | 'graphic-only';
  size?: number;
  className?: string;
}

export const DigiTwinLogo: React.FC<DigiTwinLogoProps> = ({
  layout = 'horizontal',
  size = 36,
  className = '',
}) => {
  return (
    <div className={`flex items-center gap-2.5 select-none ${className}`}>
      <div
        className="relative flex items-center justify-center shrink-0"
        style={{ width: size, height: size }}
      >
        <img
          src={DIGITWIN_LOGO_URL}
          alt="DigiTwin XR Hexagon Emblem"
          referrerPolicy="no-referrer"
          className="h-full w-full object-contain drop-shadow-[0_0_10px_rgba(27,127,121,0.35)] transition-transform duration-300 hover:scale-105"
        />
      </div>
      {layout !== 'graphic-only' && (
        <div className="flex flex-col text-left justify-center">
          <div className="flex items-center gap-1.5 leading-none">
            <span className="font-display text-sm font-extrabold tracking-tight text-white">
              DigiTwin XR
            </span>
            <span className="rounded border border-[#D9A441]/40 bg-[#D9A441]/10 px-1 py-0.5 font-mono text-[8px] font-bold text-[#D9A441]">
              GCDTP
            </span>
          </div>
          <span className="mt-0.5 font-mono text-[9px] text-slate-400 tracking-wider">
            GeoClimate Digital Twin · Botswana
          </span>
        </div>
      )}
    </div>
  );
};
