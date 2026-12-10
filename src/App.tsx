import { ErrorBoundary } from './components/ErrorBoundary';
import { FinanceApp } from './components/FinanceApp';
import { GlassStyles } from '@/components/liquid-glass';

export default function App() {
  return (
    <ErrorBoundary>
      <GlassStyles />
      <FinanceApp />
    </ErrorBoundary>
  );
}
