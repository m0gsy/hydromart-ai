// AK-4d: ONE map from the registry's agent ids to the vendored Phosphor icons (Desain Akrab pages 22 to 25), shown in an
// info-bg circle left of the name. An agent the map does not know gets a neutral icon.
import { ChartLineUpIcon, ChatCircleTextIcon, ClockIcon, CoinsIcon, FileTextIcon, HandshakeIcon, InfoIcon, LockSimpleIcon, MegaphoneIcon, StarIcon, StorefrontIcon, TrayIcon, UsersThreeIcon } from '@/components/icons';

type Icon = (p: { className?: string }) => React.ReactElement;

export const AGENT_ICON: Record<string, Icon> = {
  iklan: MegaphoneIcon,
  'tindak-lanjut': ChatCircleTextIcon,
  konten: FileTextIcon,
  'kepala-tim': UsersThreeIcon,
  'riset-pasar': ChartLineUpIcon,
  reputasi: StarIcon,
  'penerima-lead': TrayIcon,
  keuangan: CoinsIcon,
  kepatuhan: LockSimpleIcon,
  'layanan-pelanggan': ChatCircleTextIcon,
  'cs-faq': ChatCircleTextIcon,
  penjadwal: ClockIcon,
  'stok-depot': StorefrontIcon,
  'sdm-ops': UsersThreeIcon,
  'sales-asisten': HandshakeIcon,
};

export function AgentIcon({ id, size = 'small' }: { id: string; size?: 'small' | 'large' }) {
  const Icon = AGENT_ICON[id] ?? InfoIcon;
  return (
    <span className={`flex shrink-0 items-center justify-center rounded-pill bg-info-bg text-accent ${size === 'large' ? 'size-12' : 'size-10'}`}>
      <Icon className={size === 'large' ? 'size-7' : 'size-6'} />
    </span>
  );
}
