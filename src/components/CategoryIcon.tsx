import { ArrowDownLeft, BookOpen, BriefcaseBusiness, CarFront, CircleDollarSign, HeartPulse, House, Landmark, Laptop, Package, PartyPopper, ShieldCheck, ShoppingBag, ShoppingCart, TrendingUp, Utensils, Zap, type LucideIcon } from 'lucide-react';
import { getCategoryColor } from '../constants/categories';

const icons: Record<string, LucideIcon> = {
  Mercado: ShoppingCart,
  Alimentação: Utensils,
  Transporte: CarFront,
  Moradia: House,
  Lazer: PartyPopper,
  Saúde: HeartPulse,
  Educação: BookOpen,
  'Contas e serviços': Zap,
  Compras: ShoppingBag,
  Empréstimos: Landmark,
  Seguros: ShieldCheck,
  'Outros gastos': Package,
  Salário: BriefcaseBusiness,
  'Renda extra': Laptop,
  Rendimentos: TrendingUp,
  'Outras entradas': ArrowDownLeft,
  'Empréstimo recebido': Landmark,
};

export function CategoryIcon({ label, size = 18, tinted = false }: { label: string; size?: number; tinted?: boolean }) {
  const Icon = icons[label] ?? CircleDollarSign;
  if (!tinted) {
    return <Icon size={size} strokeWidth={1.9} aria-hidden="true" />;
  }
  const color = getCategoryColor(label);
  return (
    <span
      className="category-badge-tint"
      style={{ '--cat-color': color } as React.CSSProperties}
      aria-hidden="true"
    >
      <Icon size={size} strokeWidth={2} />
    </span>
  );
}
