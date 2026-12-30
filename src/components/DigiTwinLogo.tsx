import React from 'react';
import { DIGITWIN_LOGO_URL } from '../data/gcdtpData';

interface DigiTwinLogoProps {
  layout?: 'horizontal' | 'graphic-only';
  size?: number;
  className?: string;
}

export const DigiTwinLogo: React.FC<DigiTwinLogoProps> = ({
  layout = 'horizontal',
  size = 32,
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
          alt="GCDTP GeoClimate Digital Twin Platform emblem"
          referrerPolicy="no-referrer"
          className="h-full w-full object-contain"
        />
      </div>
      {layout !== 'graphic-only' && (
        <div className="flex flex-col text-left justify-center leading-tight">
          <span className="font-display text-sm font-bold tracking-tight text-white whitespace-nowrap">
            GCDTP
          </span>
          <span className="text-[11px] text-slate-300 whitespace-nowrap">
            GeoClimate Digital Twin Platform
          </span>
        </div>
      )}
    </div>
  );
};
