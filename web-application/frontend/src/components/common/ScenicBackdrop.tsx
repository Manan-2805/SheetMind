import { useReducedMotion } from 'framer-motion';

const sceneVideo =
  'https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/hf_20260508_064122_c4750c0e-7476-4b44-94a2-a85a65c63bf2.mp4';

/** Render the public scenic background with a still scene for reduced motion. */
export function ScenicBackdrop({ dimmed = false }: { dimmed?: boolean }) {
  const reduceMotion = useReducedMotion();

  return (
    <div className="marketing-scene pointer-events-none fixed inset-0 z-0" aria-hidden="true">
      {!reduceMotion && (
        <video
          autoPlay
          loop
          muted
          playsInline
          className={`h-full w-full object-cover ${dimmed ? 'opacity-60' : ''}`}
          src={sceneVideo}
        />
      )}
      {dimmed && <div className="absolute inset-0 bg-[#0c0c0c]/40" />}
    </div>
  );
}
