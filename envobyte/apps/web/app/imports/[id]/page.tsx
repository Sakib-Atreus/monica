'use client';

import type {
  ImportErrorResponse,
  ImportProgressResponse,
} from '@envobyte/shared';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';

import {
  downloadErrorsCsv,
  fetchImport,
  fetchImportErrors,
} from '../../../lib/api-client';

const TERMINAL = ['completed', 'failed'];

export default function ImportProgressPage() {
  const params = useParams<{ id: string }>();
  const id = Number(params.id);

  const [status, setStatus] = useState<ImportProgressResponse | null>(null);
  const [errors, setErrors] = useState<ImportErrorResponse[]>([]);
  const [errorTotal, setErrorTotal] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);

  const loadErrors = useCallback(async () => {
    try {
      const result = await fetchImportErrors(id);
      setErrors(result.items);
      setErrorTotal(result.total);
    } catch {
      // A missing error list is not worth interrupting the progress view for.
    }
  }, [id]);

  useEffect(() => {
    let cancelled = false;

    async function poll() {
      try {
        const next = await fetchImport(id);

        if (cancelled) {
          return;
        }

        setStatus(next);

        if (TERMINAL.includes(next.status)) {
          if (next.failed_rows > 0) {
            await loadErrors();
          }
          return; // stop polling — nothing more will change
        }

        setTimeout(poll, 1500);
      } catch (cause) {
        if (!cancelled) {
          setProblem(cause instanceof Error ? cause.message : 'Request failed');
        }
      }
    }

    void poll();

    return () => {
      cancelled = true;
    };
  }, [id, loadErrors]);

  if (problem) {
    return (
      <>
        <h1>Import #{id}</h1>
        <p className="error-text">{problem}</p>
        <Link href="/">Back</Link>
      </>
    );
  }

  if (!status) {
    return <p className="subtitle">Loading import #{id}…</p>;
  }

  return (
    <>
      <h1>{status.filename}</h1>
      <p className="subtitle">
        Import #{status.id} · <span className={`badge ${status.status}`}>{status.status}</span>
      </p>

      <div className="panel">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <strong>{status.progress_pct}%</strong>
          <span className="subtitle" style={{ margin: 0 }}>
            {status.processed_rows} of {status.total_rows} rows
          </span>
        </div>

        <div className="bar">
          <div style={{ width: `${status.progress_pct}%` }} />
        </div>

        <div className="stats">
          <div className="stat">
            <div className="value">{status.total_rows}</div>
            <div className="label">Total rows</div>
          </div>
          <div className="stat">
            <div className="value">{status.processed_rows}</div>
            <div className="label">Processed</div>
          </div>
          <div className="stat">
            <div className="value">
              {status.processed_rows - status.failed_rows}
            </div>
            <div className="label">Imported</div>
          </div>
          <div className="stat">
            <div className="value">{status.failed_rows}</div>
            <div className="label">Rejected</div>
          </div>
        </div>

        {status.failure_message ? (
          <p className="error-text">{status.failure_message}</p>
        ) : null}
      </div>

      {errorTotal > 0 ? (
        <div className="panel">
          <div
            className="row"
            style={{ justifyContent: 'space-between', marginBottom: 12 }}
          >
            <strong>Rejected rows ({errorTotal})</strong>
            <button
              type="button"
              className="secondary"
              onClick={() => void downloadErrorsCsv(id)}
            >
              Download CSV
            </button>
          </div>

          <table>
            <thead>
              <tr>
                <th style={{ width: 70 }}>Row</th>
                <th style={{ width: 120 }}>Column</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {errors.map((error, index) => (
                <tr key={`${error.row_number}-${index}`}>
                  <td>{error.row_number}</td>
                  <td>{error.column_name ?? '—'}</td>
                  <td>{error.error_message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <Link href="/">Import another file</Link>
    </>
  );
}
