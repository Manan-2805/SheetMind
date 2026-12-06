import { motion, useReducedMotion } from 'framer-motion';
import { Link } from 'react-router-dom';

import { ScenicBackdrop } from '@/components/common/ScenicBackdrop';

export default function NotFoundPage() {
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
        <h1 className="text-[90px] md:text-[110px] font-black leading-none tracking-tighter text-transparent bg-clip-text bg-gradient-to-r from-brand to-[#a78bfa]">
          404
        </h1>
        <h2 className="mt-4 text-2xl font-semibold text-white tracking-tight">Page not found</h2>
        <p className="mt-2 text-sm text-white/60 leading-relaxed">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-8 flex gap-4 w-full">
          <Link
            to="/"
            className="flex-1 rounded-full py-2.5 text-sm font-medium bg-[#7241d7] hover:bg-[#6834cb] text-white transition-all text-center"
          >
            Go Home
          </Link>
          <Link
            to="/docs"
            className="flex-1 rounded-full py-2.5 text-sm font-medium border border-white/10 hover:bg-white/5 text-white/80 transition-all text-center"
          >
            Read Docs
          </Link>
        </div>
      </motion.div>
    </main>
  );
}
