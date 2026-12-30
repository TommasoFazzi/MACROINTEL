'use client';

import useSWR from 'swr';
import type { ReportsResponse, ReportDetailResponse, ReportComparisonResponse, ReportType, ApiError } from '@/types/dashboard';

/**
 * SWR fetcher with error handling and timeout
 */
const fetcher = async <T>(url: string): Promise<T> => {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000); // 10s timeout

  try {
    const res = await fetch(url, {
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!res.ok) {
      const error = new Error(`API error: ${res.status}`) as ApiError;
      error.status = res.status;
      error.isOffline = false;
      throw error;
    }

    return res.json();
  } catch (err) {
    clearTimeout(timeoutId);

    // Check if it's an abort error or network error
    if (err instanceof Error) {
      if (err.name === 'AbortError') {
        const error = new Error('Request timeout') as ApiError;
        error.isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
        throw error;
      }

      // Network error (API offline)
      if (err.message === 'Failed to fetch' || err.name === 'TypeError') {
        const error = new Error('API non raggiungibile') as ApiError;
        error.isOffline = typeof navigator !== 'undefined' ? !navigator.onLine : true;
        throw error;
      }
    }

    throw err;
  }
};

/**
 * Hook for fetching reports with pagination
 */
export function useReports(page: number = 1, perPage: number = 10, type: ReportType | null = null) {
  const { data, error, isLoading, mutate } = useSWR<ReportsResponse, ApiError>(
    `/api/proxy/reports?page=${page}&per_page=${perPage}${type ? `&report_type=${type}` : ''}`,
    fetcher,
    {
      revalidateOnFocus: false,         // Don't re-fetch on tab focus
      dedupingInterval: 60000,          // Dedupe requests within 60s
      errorRetryCount: 2,
      keepPreviousData: true,           // Keep previous data while loading new page
      shouldRetryOnError: (err: ApiError) => !err.isOffline,
    }
  );

  return {
    reports: data?.data?.reports,
    pagination: data?.data?.pagination,
    generatedAt: data?.generated_at,
    isLoading,
    error,
    refresh: mutate,
  };
}

/** Every report between two days (YYYY-MM-DD, both included), newest first. */
export function useReportsBetween(from: string, to: string, type: ReportType | null = null) {
  const { data, error, isLoading, mutate } = useSWR<ReportsResponse, ApiError>(
    `/api/proxy/reports?per_page=100&date_from=${from}&date_to=${to}${type ? `&report_type=${type}` : ''}`,
    fetcher,
    {
      revalidateOnFocus: false,
      dedupingInterval: 300000,
      errorRetryCount: 2,
      shouldRetryOnError: (err: ApiError) => !err.isOffline,
    }
  );
  return { reports: data?.data?.reports, isLoading, error, refresh: mutate };
}

/**
 * Hook for fetching a single report detail
 */
export function useReportDetail(reportId: number | null) {
  const { data, error, isLoading } = useSWR<ReportDetailResponse, ApiError>(
    reportId ? `/api/proxy/reports/${reportId}` : null,
    fetcher,
    {
      revalidateOnFocus: false,
      dedupingInterval: 120000,         // Cache report detail for 2 minutes
      errorRetryCount: 2,
      shouldRetryOnError: (err: ApiError) => !err.isOffline,
    }
  );

  return {
    report: data?.data,
    isLoading,
    error,
  };
}

/**
 * Hook for comparing two reports and getting delta analysis
 * Key is null when either ID is null, disabling the SWR hook
 */
export function useReportCompare(reportIdA: number | null, reportIdB: number | null) {
  const key = reportIdA && reportIdB ? `/api/proxy/reports/compare?ids=${reportIdA},${reportIdB}` : null;
  const { data, error, isLoading } = useSWR<ReportComparisonResponse, ApiError>(
    key,
    fetcher,
    {
      revalidateOnFocus: false,
      dedupingInterval: 86400000,       // Cache comparison for 24 hours (reports are static)
      errorRetryCount: 1,               // Minimal retry for expensive LLM call
      shouldRetryOnError: (err: ApiError) => !err.isOffline,
    }
  );

  return {
    comparison: data?.data,
    isLoading,
    error,
  };
}
