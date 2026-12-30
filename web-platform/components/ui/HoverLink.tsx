'use client';

import Link from 'next/link';
import { useState, type ComponentProps } from 'react';

/**
 * A link that prepares its page when the reader points at it. Next.js would do it for every link on
 * screen: about ten extra requests per page, which count towards the server's limit per address.
 */
export default function HoverLink(props: Omit<ComponentProps<typeof Link>, 'prefetch' | 'onMouseEnter' | 'onFocus'>) {
  const [wanted, setWanted] = useState(false);
  const prepare = () => setWanted(true);
  return <Link {...props} prefetch={wanted ? null : false} onMouseEnter={prepare} onFocus={prepare} />;
}
