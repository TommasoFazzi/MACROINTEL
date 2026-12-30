// Reports API Response Types

export type ReportStatus = 'draft' | 'reviewed' | 'approved';
export type ReportType = 'daily' | 'weekly' | 'recap';

export interface ReportListItem {
  id: number;
  report_date: string;
  report_type: ReportType;
  status: ReportStatus;
  title: string | null;
  category: string | null;
  executive_summary: string | null;
  article_count: number;
  generated_at: string | null;
  reviewed_at: string | null;
}

export interface Pagination {
  page: number;
  per_page: number;
  total: number;
  pages: number;
}

export interface ReportsFilters {
  status: ReportStatus | null;
  report_type: ReportType | null;
  date_from: string | null;
  date_to: string | null;
}

export interface ReportsData {
  reports: ReportListItem[];
  pagination: Pagination;
  filters_applied: ReportsFilters;
}

export interface ReportsResponse {
  success: boolean;
  data: ReportsData;
  error: string | null;
  generated_at: string;
}

// Report Detail Types

export interface ReportSource {
  article_id: number;
  title: string;
  link: string;
  relevance_score: number | null;
  bullet_points?: string[];
  source_name?: string | null;
  published_at?: string | null;
}

export interface ReportFeedback {
  section: string;
  rating: number | null;
  comment: string | null;
}

export interface ReportSection {
  category: string;
  content: string;
  entities: string[];
}

export interface ReportContent {
  title: string;
  executive_summary: string;
  full_text: string;
  sections: ReportSection[];
}

export interface ReportMetadata {
  processing_time_ms: number | null;
  token_count: number | null;
}

/** A report that another one was written from. */
export interface BaseReport {
  id: number;
  report_date: string;
  report_type: ReportType;
  title: string | null;
}

export interface ReportDetail {
  id: number;
  report_date: string;
  report_type: ReportType;
  status: ReportStatus;
  model_used: string | null;
  content: ReportContent;
  sources: ReportSource[];
  /** Dailies behind a weekly, weeklies behind a recap; oldest first. */
  based_on: BaseReport[];
  feedback: ReportFeedback[];
  metadata: ReportMetadata;
}

export interface ReportDetailResponse {
  success: boolean;
  data: ReportDetail;
  generated_at: string;
}

// Report Comparison Types

export interface ComparisonDelta {
  new_developments: string[];
  resolved_topics: string[];
  trend_shifts: string[];
  persistent_themes: string[];
}

export interface ReportComparisonData {
  report_a: {
    id: number;
    date: string;
    type: ReportType;
  };
  report_b: {
    id: number;
    date: string;
    type: ReportType;
  };
  delta: ComparisonDelta;
}

export interface ReportComparisonResponse {
  success: boolean;
  data: ReportComparisonData;
  generated_at: string;
}

// Error types
export interface ApiError extends Error {
  status?: number;
  isOffline: boolean;
}
