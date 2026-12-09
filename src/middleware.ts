import { auth } from '@/lib/auth'
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { canAccessRoute } from '@/lib/nav-permissions'
import type { Role } from '@/lib/permissions'

const PUBLIC_PATHS = ['/login']
// Service-to-service callbacks authenticate with their own shared-secret
// handler (e.g. x-sampling-secret), not a browser session. The handler rejects
// a missing or empty secret, so exempting the path here adds no open endpoint.
const SECRET_AUTH_PATHS = ['/api/internal/']

export default auth((req: NextRequest & { auth: { user?: { role?: string } } | null }) => {
  const { pathname } = req.nextUrl
  const isSecretAuth = SECRET_AUTH_PATHS.some((p) => pathname.startsWith(p))
  const isPublic = PUBLIC_PATHS.some((p) => pathname.startsWith(p)) || isSecretAuth

  if (!req.auth && pathname.startsWith('/api/') && !isSecretAuth) {
    // fetch() callers expect JSON, not a redirect to the HTML login page.
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  }

  if (!req.auth && !isPublic) {
    return NextResponse.redirect(new URL('/login', req.url))
  }

  if (req.auth && pathname === '/login') {
    return NextResponse.redirect(new URL('/dashboard', req.url))
  }

  // Skip API routes — they enforce their own authorization
  if (pathname.startsWith('/api/')) {
    return NextResponse.next()
  }

  if (req.auth) {
    const role = req.auth.user?.role as Role | undefined
    if (role && !canAccessRoute(role, pathname)) {
      return NextResponse.redirect(new URL('/access-denied', req.url))
    }
  }

  return NextResponse.next()
})

export const config = {
  matcher: ['/((?!api/auth|_next/static|_next/image|favicon.ico).*)'],
}
