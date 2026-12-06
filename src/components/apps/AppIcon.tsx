import {
  BarChart3,
  Bot,
  Briefcase,
  ClipboardCheck,
  FileText,
  Inbox,
  Mail,
  MessageSquare,
  Search,
  Sparkles,
  Users,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import type { AppIcon as AppIconKey } from '@/modules/apps/constants';

export const APP_ICON_COMPONENTS: Record<AppIconKey, LucideIcon> = {
  sparkles: Sparkles,
  'file-text': FileText,
  users: Users,
  mail: Mail,
  'message-square': MessageSquare,
  'clipboard-check': ClipboardCheck,
  search: Search,
  bot: Bot,
  inbox: Inbox,
  briefcase: Briefcase,
  'bar-chart': BarChart3,
  zap: Zap,
};

export function AppIcon({ icon, className }: { icon: string; className?: string }) {
  const Icon = APP_ICON_COMPONENTS[icon as AppIconKey] ?? Sparkles;
  return <Icon className={className} />;
}
