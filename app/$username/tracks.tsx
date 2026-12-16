import { createFileRoute } from '@tanstack/react-router';
import ErrorBoundary from '@/lib/components/Error/ErrorBoundary';
import TracksTable from '@/lib/components/crate-explorer/tracks/TracksTable';
import { LibraryHeader } from '@/lib/components/crate-explorer/LibraryHeader';

export const Route = createFileRoute('/$username/tracks')({
  component: TracksPage,
});

function TracksPage() {
  return (
    <div className="mx-auto w-full max-w-7xl px-4 pb-16 sm:px-6 lg:px-8">
      <LibraryHeader active="tracks" title="Your tracks" />
      <ErrorBoundary>
        <div className="py-4 sm:py-5">
          <TracksTable />
        </div>
      </ErrorBoundary>
    </div>
  );
}
