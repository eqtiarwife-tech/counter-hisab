import React from 'react';
import { Download } from 'lucide-react';

interface PWAInstallButtonProps {
  isInstallable: boolean;
  onInstall: () => Promise<boolean>;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  isInstallable,
  onInstall,
}) => {
  if (!isInstallable) return null;

  return (
    <button
      type="button"
      onClick={() => void onInstall()}
      className="px-3 py-1.5 text-sm font-bold text-emerald-950 bg-amber-300 hover:bg-amber-200 border border-amber-200 rounded-sm flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 shadow-sm"
    >
      <Download className="w-4 h-4" />
      Install App
    </button>
  );
};
