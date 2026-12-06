import { Menu, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';

import { LogoMark } from '@/components/common/LogoMark';
import DocsSidebar from '@/components/docs/DocsSidebar';

export default function DocsLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const sidebar = useRef<HTMLDialogElement>(null);
  const articleScroll = useRef<HTMLElement>(null);
  const { pathname } = useLocation();

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1024px)');
    const closeOnDesktop = () => {
      if (desktop.matches) sidebar.current?.close();
    };
    desktop.addEventListener('change', closeOnDesktop);
    return () => desktop.removeEventListener('change', closeOnDesktop);
  }, []);

  useEffect(() => {
    articleScroll.current?.scrollTo(0, 0);
  }, [pathname]);

  function openSidebar() {
    sidebar.current?.showModal();
    setSidebarOpen(true);
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-bg-base text-text-primary">
      <a
        href="#docs-content"
        onClick={(event) => {
          event.preventDefault();
          articleScroll.current?.focus();
        }}
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-2 focus:z-50 focus:rounded-md focus:bg-bg-card focus:px-3 focus:py-2"
      >
        Skip to documentation
      </a>
      <header className="material-popover z-10 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border-default px-3 sm:px-6">
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="grid h-10 w-10 place-items-center rounded-lg border border-border-default hover:bg-white/10 lg:hidden"
            aria-label="Open documentation navigation"
            aria-controls="docs-drawer"
            aria-expanded={sidebarOpen}
            onClick={openSidebar}
          >
            <Menu size={19} aria-hidden="true" />
          </button>
          <Link to="/" className="flex items-center gap-2.5 rounded-sm">
            <LogoMark className="size-6 shrink-0" />
            <span className="text-sm font-bold tracking-wide">SheetMind</span>
          </Link>
        </div>
        <Link to="/" className="rounded-sm text-sm text-text-secondary hover:text-white">
          Back to App
        </Link>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-64 shrink-0 overflow-y-auto lg:block xl:w-[280px]">
          <DocsSidebar />
        </aside>
        <dialog
          id="docs-drawer"
          ref={sidebar}
          aria-label="Documentation navigation"
          onClose={() => setSidebarOpen(false)}
          onPointerDown={(event) => {
            if (
              event.target === event.currentTarget &&
              event.clientX >= event.currentTarget.getBoundingClientRect().right
            ) {
              sidebar.current?.close();
            }
          }}
          className="docs-drawer material-popover material-dialog lg:hidden"
        >
          <div className="material-popover sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-border-default px-4 py-2">
            <span className="text-sm font-semibold">Documentation</span>
            <button
              type="button"
              className="grid h-10 w-10 place-items-center rounded-lg hover:bg-white/10"
              aria-label="Close documentation navigation"
              onClick={() => sidebar.current?.close()}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>
          <DocsSidebar onClose={() => sidebar.current?.close()} />
        </dialog>

        <main
          id="docs-content"
          ref={articleScroll}
          tabIndex={-1}
          className="min-w-0 flex-1 overflow-y-auto px-3 py-5 sm:px-6 md:py-8 xl:px-10"
        >
          <div className="material-surface mx-auto max-w-4xl rounded-2xl p-4 sm:p-7 md:p-10">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
