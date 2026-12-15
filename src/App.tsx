import { useEffect } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FinanceApp } from './components/FinanceApp';
import { GlassStyles, setGlassTempo } from '@/components/liquid-glass';

export default function App() {
  useEffect(() => {
    setGlassTempo('quick');
  }, []);

  return (
    <ErrorBoundary>
      <GlassStyles />
      <FinanceApp />
    </ErrorBoundary>
  );
}
