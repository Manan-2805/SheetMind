import { motion, useReducedMotion } from 'framer-motion';
import { Wrench } from 'lucide-react';

import { ScenicBackdrop } from '@/components/common/ScenicBackdrop';

export default function MaintenancePage() {
  const reduceMotion = useReducedMotion();
  return (
    <main className="relative min-h-screen flex items-center justify-center bg-[#0c0c0c] text-white px-6">
      <ScenicBackdrop />

      <motion.div
        className="relative z-10 w-full max-w-[460px] p-10 md:p-12 material-surface text-white shadow-2xl rounded-3xl flex flex-col items-center text-center"
        initial={reduceMotion ? false : { opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: 'easeOut' }}
      >
        <Wrench
          size={56}
          className="motion-safe:animate-[spin_8s_linear_infinite] text-brand"
          style={{ filter: 'drop-shadow(0 0 10px rgba(139, 92, 246, 0.4))' }}
        />
        <h1 className="mt-6 text-2xl font-bold text-white tracking-tight">Under Maintenance</h1>
        <p className="mt-3 text-sm text-white/60 leading-relaxed">
          We're making some improvements to SheetMind. We will be back shortly.
        </p>
        <p className="mt-6 text-xs text-text-secondary tracking-wide uppercase font-semibold">
          Thank you for your patience
        </p>
      </motion.div>
    </main>
  );
}
