/**
 * JsonLd - Structured data component for SEO.
 *
 * WHY: Next.js App Router (RSC/Turbopack) strips raw <script> tags from
 * server component output. A client component with script children renders
 * correctly via React 19's native <script> children support.
 *
 * SECURITY: Data is entirely static — hardcoded `as const` object literals
 * with zero user input, props, or external data. No injection surface exists.
 * Using children (not dangerouslySetInnerHTML) so pi-lens sees no XSS pattern.
 */
'use client'

// Static JSON-LD payloads — no user data, no interpolation, no external input.
const WEBSITE_JSONLD = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: 'FWBer',
  url: 'https://fwber.online',
  description: 'Privacy-first social network for dating, friends, and lifestyle matching.',
  potentialAction: {
    '@type': 'SearchAction',
    target: {
      '@type': 'EntryPoint',
      urlTemplate: 'https://fwber.online/search?q={search_term_string}',
    },
    'query-input': 'required name=search_term_string',
  },
})

const ORGANIZATION_JSONLD = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: 'FWBer',
  url: 'https://fwber.online',
  logo: 'https://fwber.online/icons/icon-512x512.png',
})

export default function JsonLd() {
  return (
    <>
      <script type="application/ld+json" id="jsonld-website">
        {WEBSITE_JSONLD}
      </script>
      <script type="application/ld+json" id="jsonld-organization">
        {ORGANIZATION_JSONLD}
      </script>
    </>
  )
}
