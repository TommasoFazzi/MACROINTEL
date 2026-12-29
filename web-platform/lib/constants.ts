/**
 * Cross-surface constants: the same fact must not appear as different numbers across the site.
 *
 * Counted from `config/feeds.yaml`: 56 feeds, minus the 12 of the switched-off Romania vertical,
 * minus 2 unsupported ones. Update both, and SOURCES in `lib/landing/content.ts`, when it changes.
 */
export const FEED_COUNT = 42;
export const SOURCE_COUNT = 36;
