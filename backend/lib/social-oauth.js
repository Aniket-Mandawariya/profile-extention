import fs from 'node:fs';
import crypto from 'node:crypto';
import { getPublicConfig } from './env.js';

/**
 * Official OAuth 2.0 + Auto-Publish adapters for YouTube, Instagram, and LinkedIn.
 * Secrets are read exclusively from backend environment variables.
 */

export function getOAuthSupport() {
  return {
    youtube: Boolean(process.env.YOUTUBE_CLIENT_ID && process.env.YOUTUBE_CLIENT_SECRET),
    instagram: Boolean(process.env.META_APP_ID && process.env.META_APP_SECRET),
    linkedin: Boolean(process.env.LINKEDIN_CLIENT_ID && process.env.LINKEDIN_CLIENT_SECRET)
  };
}

export function buildOAuthStartUrl(platform, store, returnTo) {
  const { publicBaseUrl } = getPublicConfig();
  const redirectUri = `${publicBaseUrl}/api/oauth/${platform}/callback`;
  const state = crypto.randomBytes(16).toString('hex');
  store.saveOAuthState(state, { platform, returnTo });

  if (platform === 'youtube') {
    const clientId = process.env.YOUTUBE_CLIENT_ID;
    if (!clientId) throw new Error('YOUTUBE_CLIENT_ID is not configured in backend/.env.');
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      access_type: 'offline',
      prompt: 'consent',
      scope: 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly',
      state
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }

  if (platform === 'instagram') {
    const appId = process.env.META_APP_ID;
    if (!appId) throw new Error('META_APP_ID is not configured in backend/.env.');
    const params = new URLSearchParams({
      client_id: appId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'instagram_basic,instagram_content_publish,pages_show_list,pages_read_engagement',
      state
    });
    return `https://www.facebook.com/v20.0/dialog/oauth?${params.toString()}`;
  }

  if (platform === 'linkedin') {
    const clientId = process.env.LINKEDIN_CLIENT_ID;
    if (!clientId) throw new Error('LINKEDIN_CLIENT_ID is not configured in backend/.env.');
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: 'openid profile w_member_social',
      state
    });
    return `https://www.linkedin.com/oauth/v2/authorization?${params.toString()}`;
  }

  throw new Error(`Unsupported OAuth platform: ${platform}`);
}

export async function handleOAuthCallback(platform, code, state, store) {
  const savedState = store.consumeOAuthState(state);
  if (!savedState || savedState.platform !== platform) {
    throw new Error('Invalid or expired OAuth state.');
  }

  const { publicBaseUrl } = getPublicConfig();
  const redirectUri = `${publicBaseUrl}/api/oauth/${platform}/callback`;

  if (platform === 'youtube') {
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: process.env.YOUTUBE_CLIENT_ID,
        client_secret: process.env.YOUTUBE_CLIENT_SECRET,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code'
      })
    });
    const tokens = await res.json();
    if (!res.ok) throw new Error(tokens.error_description || 'YouTube OAuth failed.');

    let accountName = 'YouTube Channel';
    const chRes = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', {
      headers: { Authorization: `Bearer ${tokens.access_token}` }
    });
    if (chRes.ok) {
      const chData = await chRes.json();
      accountName = chData?.items?.[0]?.snippet?.title || accountName;
    }

    store.saveConnection('youtube', {
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiresAt: Date.now() + (tokens.expires_in || 3600) * 1000,
      accountName
    });
    return savedState;
  }

  if (platform === 'instagram') {
    const tokenUrl = new URL('https://graph.facebook.com/v20.0/oauth/access_token');
    tokenUrl.searchParams.set('client_id', process.env.META_APP_ID);
    tokenUrl.searchParams.set('client_secret', process.env.META_APP_SECRET);
    tokenUrl.searchParams.set('redirect_uri', redirectUri);
    tokenUrl.searchParams.set('code', code);

    const res = await fetch(tokenUrl);
    const tokens = await res.json();
    if (!res.ok) throw new Error(tokens.error?.message || 'Instagram OAuth failed.');

    // Discover connected Instagram Business/Creator account via Facebook Pages
    const pagesRes = await fetch(
      `https://graph.facebook.com/v20.0/me/accounts?fields=name,instagram_business_account{id,username}&access_token=${encodeURIComponent(tokens.access_token)}`
    );
    const pagesData = await pagesRes.json();
    const igAccount = (pagesData.data || []).find((p) => p.instagram_business_account)?.instagram_business_account;
    if (!igAccount?.id) {
      throw new Error('No Instagram Business/Creator account linked to your Facebook Page was found.');
    }

    store.saveConnection('instagram', {
      accessToken: tokens.access_token,
      igUserId: igAccount.id,
      accountName: `@${igAccount.username || igAccount.id}`,
      expiresAt: Date.now() + (tokens.expires_in || 5184000) * 1000
    });
    return savedState;
  }

  if (platform === 'linkedin') {
    const res = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: process.env.LINKEDIN_CLIENT_ID,
        client_secret: process.env.LINKEDIN_CLIENT_SECRET,
        redirect_uri: redirectUri
      })
    });
    const tokens = await res.json();
    if (!res.ok) throw new Error(tokens.error_description || 'LinkedIn OAuth failed.');

    const meRes = await fetch('https://api.linkedin.com/v2/userinfo', {
      headers: { Authorization: `Bearer ${tokens.access_token}` }
    });
    const me = meRes.ok ? await meRes.json() : {};
    if (!me.sub) throw new Error('Could not resolve LinkedIn member ID.');

    store.saveConnection('linkedin', {
      accessToken: tokens.access_token,
      memberUrn: `urn:li:person:${me.sub}`,
      accountName: me.name || 'LinkedIn Profile',
      expiresAt: Date.now() + (tokens.expires_in || 5184000) * 1000
    });
    return savedState;
  }

  throw new Error(`Unsupported platform: ${platform}`);
}

async function ensureValidYouTubeToken(conn, store) {
  if (!conn.expiresAt || Date.now() < conn.expiresAt - 60_000 || !conn.refreshToken) {
    return conn.accessToken;
  }
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.YOUTUBE_CLIENT_ID,
      client_secret: process.env.YOUTUBE_CLIENT_SECRET,
      refresh_token: conn.refreshToken,
      grant_type: 'refresh_token'
    })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error_description || 'Failed to refresh YouTube token.');

  store.saveConnection('youtube', {
    ...conn,
    accessToken: data.access_token,
    expiresAt: Date.now() + (data.expires_in || 3600) * 1000
  });
  return data.access_token;
}

async function publishToYouTube(job, conn, store) {
  if (!job.mediaPath || !fs.existsSync(job.mediaPath)) {
    throw new Error('YouTube auto-upload requires a video file.');
  }
  const token = await ensureValidYouTubeToken(conn, store);
  const videoBuffer = fs.readFileSync(job.mediaPath);
  const tags = (job.content.tags || '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 15);

  const metadata = {
    snippet: {
      title: (job.content.title || 'Untitled Video').slice(0, 100),
      description: [job.content.caption, job.content.hashtags].filter(Boolean).join('\n\n'),
      tags
    },
    status: {
      privacyStatus: job.privacy || 'public'
    }
  };

  // Step 1: Start resumable upload session
  const initRes = await fetch(
    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Length': String(videoBuffer.length),
        'X-Upload-Content-Type': job.mediaMime || 'video/mp4'
      },
      body: JSON.stringify(metadata)
    }
  );
  if (!initRes.ok) {
    const err = await initRes.text();
    throw new Error(`YouTube upload init failed: ${err.slice(0, 220)}`);
  }
  const uploadUrl = initRes.headers.get('location');
  if (!uploadUrl) throw new Error('YouTube did not return an upload URL.');

  // Step 2: Upload video bytes
  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': job.mediaMime || 'video/mp4',
      'Content-Length': String(videoBuffer.length)
    },
    body: videoBuffer
  });
  const result = await putRes.json();
  if (!putRes.ok) {
    throw new Error(result.error?.message || 'YouTube video upload failed.');
  }
  return {
    status: 'published',
    externalId: result.id,
    url: `https://youtu.be/${result.id}`
  };
}

async function publishToInstagram(job, conn) {
  if (!job.mediaPublicUrl) {
    throw new Error('Instagram Graph API requires a publicly reachable media URL (set PUBLIC_BASE_URL to your HTTPS domain).');
  }
  const caption = [job.content.title, job.content.caption, job.content.hashtags].filter(Boolean).join('\n\n');
  const isVideo = (job.mediaMime || '').startsWith('video/');

  const params = new URLSearchParams({
    caption,
    access_token: conn.accessToken
  });
  if (isVideo) {
    params.set('media_type', 'REELS');
    params.set('video_url', job.mediaPublicUrl);
  } else {
    params.set('image_url', job.mediaPublicUrl);
  }

  const createRes = await fetch(`https://graph.facebook.com/v20.0/${conn.igUserId}/media`, {
    method: 'POST',
    body: params
  });
  const created = await createRes.json();
  if (!createRes.ok || !created.id) {
    throw new Error(created.error?.message || 'Instagram container creation failed.');
  }

  const pubRes = await fetch(`https://graph.facebook.com/v20.0/${conn.igUserId}/media_publish`, {
    method: 'POST',
    body: new URLSearchParams({
      creation_id: created.id,
      access_token: conn.accessToken
    })
  });
  const published = await pubRes.json();
  if (!pubRes.ok) {
    throw new Error(published.error?.message || 'Instagram media_publish failed.');
  }

  return {
    status: 'published',
    externalId: published.id
  };
}

async function publishToLinkedIn(job, conn) {
  const commentary = [job.content.title, job.content.caption, job.content.hashtags].filter(Boolean).join('\n\n');
  const res = await fetch('https://api.linkedin.com/rest/posts', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${conn.accessToken}`,
      'Content-Type': 'application/json',
      'X-Restli-Protocol-Version': '2.0.0',
      'LinkedIn-Version': '202405'
    },
    body: JSON.stringify({
      author: conn.memberUrn,
      commentary,
      visibility: 'PUBLIC',
      distribution: {
        feedDistribution: 'MAIN_FEED',
        targetEntities: [],
        thirdPartyDistributionChannels: []
      },
      lifecycleState: 'PUBLISHED',
      isReshareDisabledByAuthor: false
    })
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`LinkedIn post failed (${res.status}): ${err.slice(0, 220)}`);
  }
  const postId = res.headers.get('x-restli-id') || 'published';
  return {
    status: 'published',
    externalId: postId
  };
}

export async function publishToPlatform(platform, job, store) {
  const conn = store.getConnection(platform);
  if (!conn) {
    return {
      status: 'simulated',
      note: `${platform} is not connected via OAuth yet — generated & queued in Dry-Run mode.`
    };
  }

  if (platform === 'youtube') return publishToYouTube(job, conn, store);
  if (platform === 'instagram') return publishToInstagram(job, conn);
  if (platform === 'linkedin') return publishToLinkedIn(job, conn);

  throw new Error(`Unsupported platform: ${platform}`);
}
