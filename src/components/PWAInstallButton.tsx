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
      className="px-3 py-1.5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-sm flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
    >
      <Download className="w-4 h-4" />
      Install App
    </button>
  );
};
