// cr: Abdul MD
// lib/railway-server.js — 10-Server (50 Slots Each = 500 Total) Pairing Portal + ForceJoin Gate + Owner Menu
'use strict'

const http = require('http')
const fs = require('fs')
const path = require('path')
const config = require('../config.js')
const referral = require('./referral.js')
const subbot = require('./subbot.js')
const pairverify = require('./pairverify.js')
const forcejoin = require('./forcejoin.js')
const botcustom = require('./botcustom.js')
const menuflow = require('./menuflow.js')

const OWNER_MENU_PASSWORD = process.env.OWNER_MENU_PASSWORD || '8408920173'
let started = false

function readBody(req, maxBytes = 12 * 1024 * 1024) {
  return new Promise((resolve) => {
    let data = ''
    let aborted = false
    req.on('data', (c) => {
      data += c
      if (data.length > maxBytes) {
        aborted = true
        req.destroy()
        resolve({ __tooLarge: true })
      }
    })
    req.on('end', () => {
      if (aborted) return
      try { resolve(JSON.parse(data || '{}')) } catch { resolve({}) }
    })
    req.on('error', () => resolve({}))
  })
}

function isAuthed(req, body) {
  const pass = String(req.headers['x-admin-pass'] || body?.password || '').trim()
  return pass === OWNER_MENU_PASSWORD
}

function escHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]))
}

function startRailwayServer() {
  if (started) return
  started = true
  const port = parseInt(process.env.PORT || '3000', 10)

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url, `http://localhost:${port}`)
    const pathname = urlObj.pathname
    pairverify.rememberOriginFromReq(req)

    // ---- SHORT VERIFICATION REDIRECT LINK (/v, /v/<phone>, /verify, /s<OWNER_NUMBER>) ----
    const ownerSlug = 's' + pairverify.getOwnerVerifyNumber()
    if (
      pathname === '/v' ||
      pathname === '/verify' ||
      pathname === '/' + ownerSlug ||
      pathname.startsWith('/v/') ||
      pathname.startsWith('/verify/') ||
      pathname.startsWith('/' + ownerSlug + '/')
    ) {
      const parts = pathname.split('/').filter(Boolean)
      const pathPhone = parts.length >= 2 ? parts[1] : ''
      const qPhone = urlObj.searchParams.get('phone') || urlObj.searchParams.get('u') || ''
      const waTarget = pairverify.getWaRedirectUrl(pathPhone || qPhone)
      res.writeHead(302, { Location: waTarget, 'Cache-Control': 'no-store' })
      return res.end()
    }

    // ---- HEALTH CHECK ----
    if (pathname === '/health' || pathname === '/api/health') {
      const fj = forcejoin.getData()
      const servers = subbot.getServerList()
      const totalUsed = servers.reduce((a, s) => a + s.used, 0)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({
        status: 'ok',
        bot: botcustom.st.data.botname || config.botName,
        mainBot: (global.__mainPairState || {}).status || 'starting',
        uptime: Math.floor(process.uptime()),
        activeSubBots: subbot.activeCount(),
        totalSlotsUsed: totalUsed,
        totalCapacity: subbot.TOTAL_SERVERS * subbot.MAX_SLOTS_PER_SERVER,
        servers,
        forceJoinEnabled: !!fj.enabled,
        channels: fj.channels.length,
        groups: fj.groups.length
      }))
    }

    // ---- LIVE 10-SERVER SLOT & HEALTH LIST ----
    if (pathname === '/api/servers') {
      const servers = subbot.getServerList()
      const totalUsed = servers.reduce((a, s) => a + s.used, 0)
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      return res.end(JSON.stringify({
        ok: true,
        totalServers: subbot.TOTAL_SERVERS,
        slotsPerServer: subbot.MAX_SLOTS_PER_SERVER,
        totalCapacity: subbot.TOTAL_SERVERS * subbot.MAX_SLOTS_PER_SERVER,
        totalUsed,
        servers
      }))
    }

    // ---- FORCE-JOIN PUBLIC GATE DATA ----
    if (pathname === '/api/forcejoin') {
      const fj = forcejoin.getData()
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      return res.end(JSON.stringify({
        ok: true,
        enabled: !!fj.enabled,
        channels: (fj.channels || []).map((c) => ({ url: c.url, jid: c.jid || null })),
        groups: (fj.groups || []).map((g) => ({ url: g.url }))
      }))
    }

    // ---- LIVE MENU BANNER ----
    if (pathname === '/api/banner') {
      const candidates = [
        path.join(__dirname, 'media', 'menu_banner.jpg'),
        path.join(__dirname, '..', 'media', 'thumbnail.jpg')
      ]
      for (const imgPath of candidates) {
        try {
          if (fs.existsSync(imgPath)) {
            const buf = fs.readFileSync(imgPath)
            res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' })
            return res.end(buf)
          }
        } catch {}
      }
      res.writeHead(404)
      return res.end('No banner')
    }

    // ---- LIVE PAIRING STATUS POLLING ----
    if (pathname === '/api/status') {
      const target = String(urlObj.searchParams.get('target') || 'sub').toLowerCase()
      if (target === 'main') {
        const ms = global.__mainPairState || { status: 'starting' }
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        return res.end(JSON.stringify({
          status: ms.status,
          phone: ms.phone || null,
          pairingCode: ms.code || null,
          qrDataUrl: ms.qrDataUrl || null,
          lastError: ms.lastError || null
        }))
      }
      const rawKey = String(urlObj.searchParams.get('phone') || '').trim()
      const lookupKey = rawKey.startsWith('qr_') ? rawKey : config.toJid(config.toDigits(rawKey))
      const st = subbot.getStatus(lookupKey)
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      return res.end(JSON.stringify(st))
    }

    if (pathname === '/api/main-status') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify(global.__mainPairState || { status: 'starting' }))
    }

    // ---- OWNER MENU AUTH ----
    if (pathname === '/api/admin/auth' && req.method === 'POST') {
      const body = await readBody(req, 4096)
      if (!isAuthed(req, body)) {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify({ ok: false, error: 'Ghalat password! Access denied.' }))
      }
      const fj = forcejoin.getData()
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({
        ok: true,
        mainBot: global.__mainPairState || { status: 'starting' },
        settings: {
          botname: botcustom.st.data.botname || config.botName,
          ownername: botcustom.st.data.ownername || config.ownerName,
          botdesc: botcustom.st.data.botdesc || '',
          bio: botcustom.st.data.bio || '',
          footer: botcustom.st.data.footer || global.footer || '',
          menuPromo: botcustom.st.data.menuPromo || global.menuPromo || '',
          menuAudio: botcustom.st.data.menuAudio || global.menuAudio || global.music || '',
          menuWithAudio: botcustom.st.data.menuWithAudio !== null ? !!botcustom.st.data.menuWithAudio : (global.menuWithAudio !== false),
          forceJoinEnabled: !!fj.enabled,
          channels: fj.channels.map((c) => c.url),
          groups: fj.groups.map((g) => g.url)
        }
      }))
    }

    // ---- OWNER MENU: MAIN BOT PAIRING (OWNER_NUMBER) ----
    if (pathname === '/api/admin/main/pair' && req.method === 'POST') {
      const body = await readBody(req, 4096)
      if (!isAuthed(req, body)) {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }))
      }
      const mode = body.mode === 'qr' ? 'qr' : 'code'
      const phone = config.toDigits(body.phone || config.OWNER_NUMBER)
      if (typeof global.__pairMainViaWeb !== 'function') {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify({ ok: false, error: 'Main bot pair handler unavailable' }))
      }
      try {
        const result = await global.__pairMainViaWeb(phone, mode)
        res.writeHead(result.ok ? 200 : 400, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify(result))
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify({ ok: false, error: e.message || 'Main bot pairing failed' }))
      }
    }

    // ---- OWNER MENU: FORCEJOIN CHANNEL/GROUP MANAGEMENT ----
    if (pathname === '/api/admin/forcejoin' && req.method === 'POST') {
      const body = await readBody(req, 8192)
      if (!isAuthed(req, body)) {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }))
      }
      const action = String(body.action || '').toLowerCase()
      let result = { ok: false, error: 'Invalid action' }
      if (action === 'add_channel') {
        result = forcejoin.addChannel(body.url)
        if (result.ok && global.sock) {
          const arr = forcejoin.getData().channels
          const last = arr[arr.length - 1]
          forcejoin.resolveChannelJid(global.sock, last).catch(() => {})
        }
      }
      else if (action === 'del_channel') result = forcejoin.delChannel(body.index)
      else if (action === 'add_group') result = forcejoin.addGroup(body.url)
      else if (action === 'del_group') result = forcejoin.delGroup(body.index)
      else if (action === 'toggle') {
        const en = forcejoin.setEnabled(!!body.enabled)
        result = { ok: true, enabled: en }
      }
      const fj = forcejoin.getData()
      res.writeHead(result.ok ? 200 : 400, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({
        ...result,
        forceJoinEnabled: !!fj.enabled,
        channels: fj.channels.map((c) => c.url),
        groups: fj.groups.map((g) => g.url)
      }))
    }

    // ---- OWNER MENU SAVE ----
    if (pathname === '/api/admin/save' && req.method === 'POST') {
      const body = await readBody(req, 12 * 1024 * 1024)
      if (body.__tooLarge) {
        res.writeHead(413, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify({ ok: false, error: 'Image size 8MB se kam rakhein.' }))
      }
      if (!isAuthed(req, body)) {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify({ ok: false, error: 'Unauthorized: Ghalat password.' }))
      }

      const applied = []
      const patch = {}
      if (typeof body.botname === 'string' && body.botname.trim()) patch.botname = body.botname.trim()
      if (typeof body.ownername === 'string' && body.ownername.trim()) patch.ownername = body.ownername.trim()
      if (typeof body.botdesc === 'string') patch.botdesc = body.botdesc.trim()
      if (typeof body.bio === 'string') patch.bio = body.bio.trim()
      if (typeof body.footer === 'string') patch.footer = body.footer.trim()
      if (typeof body.menuPromo === 'string') patch.menuPromo = body.menuPromo.trim()

      const prevAudio = botcustom.st.data.menuAudio || ''
      if (typeof body.menuAudio === 'string') {
        const cleanUrl = menuflow.normalizeAudioUrl(body.menuAudio)
        patch.menuAudio = cleanUrl
        if (cleanUrl && /^https?:\/\//i.test(cleanUrl)) {
          try {
            const dl = await menuflow.downloadAudioBuffer(cleanUrl, true)
            applied.push(`Menu Audio Cached (${(dl.buffer.length / 1024).toFixed(0)} KB)`)
          } catch (e) {
            applied.push(`Audio URL warning: ${e.message}`)
          }
        }
      }

      if (typeof body.menuWithAudio === 'boolean') {
        patch.menuWithAudio = body.menuWithAudio
        if (patch.menuAudio && patch.menuAudio !== prevAudio && !body.menuWithAudio) {
          patch.menuWithAudio = true
          applied.push('Menu Audio Auto-ON')
        }
      }

      botcustom.savePatch(patch)

      if (typeof body.bannerBase64 === 'string' && body.bannerBase64.includes('base64,')) {
        try {
          const buf = Buffer.from(body.bannerBase64.split('base64,')[1], 'base64')
          if (buf.length > 500) {
            botcustom.saveBannerBuffer(buf)
            applied.push('Banner updated')
          }
        } catch {}
      }

      const sock = global.mainSock || global.sock
      if (sock) {
        if (patch.botname && typeof sock.updateProfileName === 'function') {
          await sock.updateProfileName(patch.botname).then(() => applied.push('WA Name')).catch(() => {})
        }
        const bioToSet = patch.bio || patch.botdesc
        if (bioToSet && typeof sock.updateProfileStatus === 'function') {
          await sock.updateProfileStatus(bioToSet).then(() => applied.push('WA Bio')).catch(() => {})
        }
        if (typeof body.dpBase64 === 'string' && body.dpBase64.includes('base64,') && sock.user?.id && typeof sock.updateProfilePicture === 'function') {
          try {
            const dpBuf = Buffer.from(body.dpBase64.split('base64,')[1], 'base64')
            if (dpBuf.length > 500) {
              const meJid = config.toJid(sock.user.id)
              await sock.updateProfilePicture(meJid, dpBuf).then(() => applied.push('WA DP')).catch(() => {})
            }
          } catch {}
        }
      }

      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({
        ok: true,
        message: 'Bot settings save ho gayin!' + (applied.length ? ' (' + applied.join(', ') + ')' : '')
      }))
    }

    // ---- USER PAIRING ENDPOINT (ALL 10 INDEPENDENT SERVERS + FORCEJOIN GATE + SANITIZED PHONE) ----
    if (pathname === '/api/pair' && req.method === 'POST') {
      const body = await readBody(req, 16384)
      const mode = body.mode === 'qr' ? 'qr' : 'code'
      const refCode = String(body.refCode || '').trim().toUpperCase()
      const serverId = parseInt(body.serverId, 10) || 1
      const fj = forcejoin.getData()

      // Enforce Website Force-Join Channel Gate when enabled & channels are configured
      if (fj.enabled && fj.channels.length > 0 && body.channelConfirmed !== true) {
        res.writeHead(400, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify({
          ok: false,
          code: 'CHANNEL_REQUIRED',
          error: 'Pehle official WhatsApp Channel follow karein aur neeche confirmation checkbox tick karein.'
        }))
      }

      let cleanPhone = ''
      if (mode === 'code') {
        const v = config.validatePhone(body.phone)
        if (!v.ok) {
          res.writeHead(400, { 'Content-Type': 'application/json' })
          return res.end(JSON.stringify({ ok: false, code: v.code, error: v.error }))
        }
        cleanPhone = v.digits
      } else {
        cleanPhone = config.toDigits(body.phone || '')
      }

      const userJid = cleanPhone ? config.toJid(cleanPhone) : `qr_${Date.now()}@s.whatsapp.net`
      if (refCode && cleanPhone) referral.redeem(userJid, refCode)

      try {
        const result = await subbot.startConnect(userJid, cleanPhone, null, { mode, serverId })
        const status = result.ok ? 200 : (result.code === 'SERVER_BUSY' ? 503 : result.code === 'TIMEOUT' ? 504 : 400)
        res.writeHead(status, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify(result))
      } catch (e) {
        console.log(`[API:/api/pair] server=S${serverId} target=${config.maskPhone(cleanPhone)} error=${e?.message || e}`)
        res.writeHead(500, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify({ ok: false, code: 'INTERNAL_ERROR', error: e.message || 'Pairing failed' }))
      }
    }

    // ---- RENDER 3D PAIRING PORTAL HTML ----
    const botname = escHtml(botcustom.st.data.botname || config.botName)
    const ownerNum = escHtml(config.OWNER_NUMBER)
    const upMin = Math.floor(process.uptime() / 60)
    const c = referral.cfg()
    const fj = forcejoin.getData()
    const mainConnected = (global.__mainPairState || {}).status === 'connected'
    const servers = subbot.getServerList()
    const totalUsed = servers.reduce((a, s) => a + s.used, 0)
    const totalCap = subbot.TOTAL_SERVERS * subbot.MAX_SLOTS_PER_SERVER
    const top = referral.leaderboard(5)
    const topHtml = top.length
      ? top.map((u, i) => `<div class="lb-row"><span>#${i + 1} +${escHtml(config.maskPhone(u.id))}</span><b>${u.valid} valid</b></div>`).join('')
      : '<div class="sub">Abhi koi valid referral nahi hua</div>'

    const hasChannelGate = !!(fj.enabled && fj.channels.length > 0)
    const gateChannelsHtml = fj.channels.map((ch, i) => {
      const href = /^https?:\/\//i.test(ch.url) ? escHtml(ch.url) : ''
      return `<div class="gate-ch"><span>📢 Channel ${i + 1}</span>${href ? `<a href="${href}" target="_blank" rel="noopener">Open & Follow ↗</a>` : `<code>${escHtml(ch.url)}</code>`}</div>`
    }).join('')

    const html = `<!DOCTYPE html><html lang="ur"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1"><title>${botname} — 3D 10-Server Pairing Portal</title><style>
    :root{--mx:50%;--my:50%;--cyan:#38bdf8;--blue:#2563eb;--purple:#a855f7;--emerald:#34d399;--gold:#facc15;}
    *{box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;}
    html,body{margin:0;padding:0;min-height:100vh;background:#030712;color:#e6f1ff;overflow-x:hidden;}
    body{display:flex;align-items:flex-start;justify-content:center;padding:28px 16px 46px;position:relative;}

    /* ---- 3D AMBIENT STAGE: CANVAS + CYBER GRID + AURORA ORBS ---- */
    #bg3d{position:fixed;inset:0;width:100%;height:100%;z-index:0;pointer-events:none;}
    .cyber-grid{position:fixed;left:-50%;right:-50%;bottom:-35%;height:85vh;z-index:0;pointer-events:none;
      background-image:
        linear-gradient(to right, rgba(56,189,248,0.16) 1px, transparent 1px),
        linear-gradient(to bottom, rgba(56,189,248,0.16) 1px, transparent 1px);
      background-size:48px 48px;
      transform:perspective(560px) rotateX(68deg);
      transform-origin:center bottom;
      mask-image:linear-gradient(to top, rgba(0,0,0,0.85) 0%, rgba(0,0,0,0.3) 55%, transparent 95%);
      -webkit-mask-image:linear-gradient(to top, rgba(0,0,0,0.85) 0%, rgba(0,0,0,0.3) 55%, transparent 95%);
      animation:gridScroll 9s linear infinite;}
    @keyframes gridScroll{0%{background-position:0 0;}100%{background-position:0 48px;}}

    .orb{position:fixed;border-radius:50%;filter:blur(70px);opacity:.42;z-index:0;pointer-events:none;will-change:transform;}
    .orb-1{width:340px;height:340px;top:-90px;left:-80px;background:radial-gradient(circle,#0284c7,transparent 70%);animation:orbFloat1 11s ease-in-out infinite alternate;}
    .orb-2{width:360px;height:360px;bottom:-110px;right:-90px;background:radial-gradient(circle,#7c3aed,transparent 70%);animation:orbFloat2 13s ease-in-out infinite alternate;}
    .orb-3{width:240px;height:240px;top:42%;left:52%;background:radial-gradient(circle,#10b981,transparent 70%);opacity:.24;animation:orbFloat3 15s ease-in-out infinite alternate;}
    @keyframes orbFloat1{0%{transform:translate3d(0,0,0) scale(1);}100%{transform:translate3d(55px,40px,0) scale(1.18);}}
    @keyframes orbFloat2{0%{transform:translate3d(0,0,0) scale(1);}100%{transform:translate3d(-60px,-45px,0) scale(1.22);}}
    @keyframes orbFloat3{0%{transform:translate3d(-40px,-20px,0) scale(.95);}100%{transform:translate3d(40px,35px,0) scale(1.15);}}

    /* ---- 3D PERSPECTIVE SCENE & HOLOGRAPHIC GLASS CARD ---- */
    .scene{width:100%;max-width:500px;margin:auto;perspective:1400px;position:relative;z-index:2;}
    .card{width:100%;border-radius:24px;padding:24px;position:relative;transform-style:preserve-3d;
      background:linear-gradient(155deg,rgba(15,26,58,0.84),rgba(7,13,32,0.92));
      backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);
      border:1px solid rgba(56,189,248,0.34);
      box-shadow:0 30px 75px rgba(0,0,0,0.75), 0 0 40px rgba(56,189,248,0.16), inset 0 1px 0 rgba(255,255,255,0.14);
      transition:transform .16s cubic-bezier(.22,.61,.36,1), box-shadow .25s ease;
      animation:cardEnter .75s cubic-bezier(.16,1,.3,1) both;
      overflow:hidden;}
    .card::before{content:'';position:absolute;inset:-2px;border-radius:26px;padding:1.5px;pointer-events:none;
      background:conic-gradient(from var(--ang,0deg), transparent 0%, rgba(56,189,248,0.85) 14%, rgba(168,85,247,0.85) 26%, transparent 40%, transparent 60%, rgba(52,211,153,0.7) 75%, transparent 90%);
      -webkit-mask:linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
      -webkit-mask-composite:xor;mask-composite:exclude;
      animation:borderSpin 7s linear infinite;opacity:.75;}
    .card::after{content:'';position:absolute;inset:0;border-radius:24px;pointer-events:none;
      background:radial-gradient(380px circle at var(--mx) var(--my), rgba(56,189,248,0.14), transparent 62%);
      opacity:.9;transition:opacity .25s;}
    @property --ang{syntax:'<angle>';initial-value:0deg;inherits:false;}
    @keyframes borderSpin{to{--ang:360deg;}}
    @keyframes cardEnter{0%{opacity:0;transform:translate3d(0,26px,-90px) rotateX(12deg) scale(.96);}100%{opacity:1;transform:translate3d(0,0,0) rotateX(0deg) scale(1);}}

    /* ---- 3D SPINNING HOLOGRAM CUBE HEADER ---- */
    .top{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:16px;transform:translateZ(26px);}
    .brand-wrap{display:flex;align-items:center;gap:11px;}
    .cube-stage{width:30px;height:30px;perspective:240px;flex-shrink:0;}
    .cube3d{width:100%;height:100%;position:relative;transform-style:preserve-3d;animation:cubeSpin 8s linear infinite;}
    .cube3d i{position:absolute;inset:4px;border-radius:5px;border:1.5px solid rgba(56,189,248,0.85);
      background:linear-gradient(135deg,rgba(56,189,248,0.28),rgba(168,85,247,0.28));
      box-shadow:0 0 12px rgba(56,189,248,0.45), inset 0 0 8px rgba(56,189,248,0.3);}
    .cube3d .f1{transform:translateZ(11px);}
    .cube3d .f2{transform:rotateY(180deg) translateZ(11px);}
    .cube3d .f3{transform:rotateY(90deg) translateZ(11px);}
    .cube3d .f4{transform:rotateY(-90deg) translateZ(11px);}
    .cube3d .f5{transform:rotateX(90deg) translateZ(11px);}
    .cube3d .f6{transform:rotateX(-90deg) translateZ(11px);}
    @keyframes cubeSpin{0%{transform:rotateX(0deg) rotateY(0deg);}100%{transform:rotateX(360deg) rotateY(360deg);}}

    .title{font-size:21px;font-weight:900;letter-spacing:.3px;
      background:linear-gradient(90deg,#f8fafc,#38bdf8,#a855f7,#34d399,#f8fafc);
      background-size:240% auto;-webkit-background-clip:text;background-clip:text;color:transparent;
      animation:titleShimmer 5s linear infinite;filter:drop-shadow(0 2px 10px rgba(56,189,248,.4));}
    @keyframes titleShimmer{0%{background-position:0% center;}100%{background-position:240% center;}}

    .top-right{display:flex;align-items:center;gap:7px;}
    .badge{padding:5px 11px;border-radius:99px;font-size:10px;font-weight:800;letter-spacing:.4px;position:relative;
      background:${mainConnected ? 'rgba(16,185,129,0.16)' : 'rgba(250,204,21,0.16)'};
      color:${mainConnected ? '#34d399' : '#facc15'};
      border:1px solid ${mainConnected ? 'rgba(16,185,129,0.48)' : 'rgba(250,204,21,0.48)'};
      box-shadow:0 0 14px ${mainConnected ? 'rgba(16,185,129,0.28)' : 'rgba(250,204,21,0.22)'};
      animation:badgePulse 2.4s ease-in-out infinite;}
    @keyframes badgePulse{0%,100%{transform:scale(1);}50%{transform:scale(1.04);box-shadow:0 0 20px rgba(56,189,248,0.4);}}

    .menu-btn{padding:6px 12px;border-radius:11px;border:1px solid rgba(250,204,21,0.5);
      background:linear-gradient(135deg,rgba(250,204,21,0.2),rgba(245,158,11,0.1));
      color:#fde047;font-size:11px;font-weight:800;cursor:pointer;
      transition:transform .18s ease, box-shadow .18s ease, background .18s ease;}
    .menu-btn:hover{transform:translateY(-2px);box-shadow:0 6px 18px rgba(250,204,21,0.28);background:rgba(250,204,21,0.26);}
    .menu-btn:active{transform:translateY(1px) scale(.97);}

    /* ---- 3D STAT BOXES ---- */
    .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:9px;margin-bottom:15px;transform:translateZ(18px);}
    .box{background:linear-gradient(160deg,rgba(9,17,38,0.82),rgba(6,11,24,0.9));
      border:1px solid rgba(56,189,248,0.24);border-radius:14px;padding:11px 8px;text-align:center;
      box-shadow:0 8px 20px rgba(0,0,0,0.35), inset 0 1px 0 rgba(255,255,255,0.08);
      transition:transform .22s cubic-bezier(.22,.61,.36,1), border-color .22s, box-shadow .22s;}
    .box:hover{transform:translateY(-4px) translateZ(12px);border-color:rgba(56,189,248,0.6);box-shadow:0 14px 26px rgba(2,132,199,0.25);}
    .box small{display:block;font-size:10px;color:#94a3b8;margin-bottom:2px;}
    .box b{font-size:13px;color:#38bdf8;text-shadow:0 0 10px rgba(56,189,248,0.4);}

    /* ---- 3D SERVER CARDS WITH SHIMMER PROGRESS ---- */
    .srv-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin-bottom:13px;transform:translateZ(14px);}
    .srv-btn{padding:10px 11px;border-radius:13px;border:1px solid rgba(56,189,248,0.24);
      background:linear-gradient(155deg,rgba(8,15,34,0.86),rgba(5,10,24,0.92));
      color:#e2e8f0;text-align:left;cursor:pointer;position:relative;overflow:hidden;
      box-shadow:0 6px 16px rgba(0,0,0,0.35), inset 0 1px 0 rgba(255,255,255,0.06);
      transition:transform .2s cubic-bezier(.22,.61,.36,1), border-color .2s, box-shadow .2s, background .2s;}
    .srv-btn:hover{transform:translateY(-3px) scale(1.015);border-color:rgba(56,189,248,0.65);box-shadow:0 12px 24px rgba(2,132,199,0.28);}
    .srv-btn:active{transform:translateY(0) scale(.98);}
    .srv-btn.active{border-color:#38bdf8;
      background:linear-gradient(145deg,rgba(2,132,199,0.36),rgba(37,99,235,0.24));
      box-shadow:0 0 20px rgba(56,189,248,0.34), 0 8px 20px rgba(0,0,0,0.4), inset 0 1px 0 rgba(255,255,255,0.2);}
    .srv-btn.full{opacity:.55;border-color:rgba(239,68,68,0.45);}
    .srv-top{display:flex;justify-content:space-between;align-items:center;font-size:12px;font-weight:800;}
    .srv-sub{font-size:11px;margin-top:4px;display:flex;justify-content:space-between;color:#cbd5e1;}
    .bar{height:5px;border-radius:99px;background:rgba(255,255,255,0.09);margin-top:6px;overflow:hidden;position:relative;}
    .bar > i{display:block;height:100%;border-radius:99px;position:relative;transition:width .45s cubic-bezier(.22,.61,.36,1);}
    .bar > i::after{content:'';position:absolute;inset:0;background:linear-gradient(90deg,transparent,rgba(255,255,255,0.55),transparent);animation:barShine 2.2s linear infinite;}
    @keyframes barShine{0%{transform:translateX(-100%);}100%{transform:translateX(100%);}}

    /* ---- CHANNEL GATE ---- */
    .gate{margin:10px 0 13px;padding:13px;border-radius:15px;
      background:linear-gradient(145deg,rgba(14,165,233,0.14),rgba(37,99,235,0.08));
      border:1px solid rgba(56,189,248,0.45);box-shadow:0 10px 24px rgba(2,132,199,0.15);}
    .gate-title{font-size:12px;font-weight:800;color:#7dd3fc;margin-bottom:6px;}
    .gate-ch{display:flex;justify-content:space-between;align-items:center;padding:7px 9px;background:rgba(6,11,24,0.75);border:1px solid rgba(56,189,248,0.18);border-radius:9px;margin-top:6px;font-size:12px;}
    .gate-ch a{color:#34d399;font-weight:800;text-decoration:none;padding:4px 10px;border-radius:8px;background:rgba(16,185,129,0.18);border:1px solid rgba(16,185,129,0.4);transition:transform .16s, box-shadow .16s;}
    .gate-ch a:hover{transform:translateY(-1px);box-shadow:0 4px 12px rgba(16,185,129,0.3);}

    /* ---- 3D TABS & GLOWING INPUTS ---- */
    .tabs{display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-bottom:13px;transform:translateZ(14px);}
    .tab{padding:11px;border-radius:12px;border:1px solid rgba(56,189,248,0.3);background:rgba(6,11,24,0.76);
      color:#94a3b8;font-weight:800;font-size:13px;cursor:pointer;
      transition:transform .18s ease, box-shadow .2s ease, background .2s ease, color .2s ease;}
    .tab:hover{transform:translateY(-2px);color:#e2e8f0;border-color:rgba(56,189,248,0.6);}
    .tab.active{background:linear-gradient(135deg,#0284c7,#2563eb,#7c3aed);background-size:180% 180%;
      color:#fff;border-color:transparent;box-shadow:0 8px 22px rgba(37,99,235,0.45), inset 0 1px 0 rgba(255,255,255,0.28);
      animation:gradShift 5s ease infinite;}
    @keyframes gradShift{0%,100%{background-position:0% 50%;}50%{background-position:100% 50%;}}

    label{display:block;font-size:11px;color:#94a3b8;margin:10px 0 5px;font-weight:700;letter-spacing:.2px;}
    input,textarea{width:100%;padding:11px 13px;border-radius:12px;border:1px solid rgba(56,189,248,0.32);
      background:rgba(5,10,26,0.88);color:#fff;font-size:13px;outline:none;
      box-shadow:inset 0 2px 6px rgba(0,0,0,0.45);
      transition:border-color .2s, box-shadow .2s, transform .2s;}
    input:focus,textarea:focus{border-color:#38bdf8;box-shadow:0 0 0 3px rgba(56,189,248,0.2), 0 0 18px rgba(56,189,248,0.22), inset 0 2px 6px rgba(0,0,0,0.45);transform:translateY(-1px);}
    textarea{min-height:60px;resize:vertical;}

    /* ---- 3D EXTRUDED NEON BUTTONS WITH LIGHT SWEEP ---- */
    .btn{width:100%;margin-top:15px;padding:13px 16px;border:none;border-radius:13px;position:relative;overflow:hidden;
      background:linear-gradient(135deg,#0284c7,#2563eb,#6366f1);background-size:200% 200%;
      color:#fff;font-weight:900;font-size:14px;letter-spacing:.3px;cursor:pointer;
      box-shadow:0 6px 0 #1e3a8a, 0 14px 28px rgba(37,99,235,0.42), inset 0 1px 0 rgba(255,255,255,0.35);
      transition:transform .16s cubic-bezier(.22,.61,.36,1), box-shadow .16s ease;
      animation:gradShift 5s ease infinite;}
    .btn::before{content:'';position:absolute;top:0;left:-85%;width:60%;height:100%;
      background:linear-gradient(115deg,transparent,rgba(255,255,255,0.34),transparent);
      transform:skewX(-20deg);animation:btnSweep 3.4s ease-in-out infinite;}
    @keyframes btnSweep{0%{left:-85%;}45%,100%{left:135%;}}
    .btn:hover:not(:disabled){transform:translateY(-2px);box-shadow:0 8px 0 #1e3a8a, 0 18px 34px rgba(56,189,248,0.48), inset 0 1px 0 rgba(255,255,255,0.4);}
    .btn:active:not(:disabled){transform:translateY(3px);box-shadow:0 3px 0 #1e3a8a, 0 6px 14px rgba(37,99,235,0.35);}
    .btn:disabled{opacity:.6;cursor:not-allowed;transform:none;}
    .btn-gold{background:linear-gradient(135deg,#d97706,#f59e0b,#fbbf24);color:#0b0e14;
      box-shadow:0 5px 0 #92400e, 0 12px 24px rgba(245,158,11,0.36), inset 0 1px 0 rgba(255,255,255,0.45);}
    .btn-gold:hover:not(:disabled){box-shadow:0 7px 0 #92400e, 0 16px 30px rgba(245,158,11,0.48);}
    .btn-green{background:linear-gradient(135deg,#059669,#10b981,#34d399);color:#fff;
      box-shadow:0 5px 0 #065f46, 0 12px 24px rgba(16,185,129,0.4);}
    .btn-sm{padding:8px 11px;border:none;border-radius:10px;background:linear-gradient(135deg,#0284c7,#2563eb);
      color:#fff;font-size:11px;font-weight:800;cursor:pointer;white-space:nowrap;
      box-shadow:0 3px 0 #1e3a8a, 0 6px 14px rgba(2,132,199,0.32);transition:transform .15s, box-shadow .15s;}
    .btn-sm:hover{transform:translateY(-1px);box-shadow:0 4px 0 #1e3a8a, 0 8px 18px rgba(56,189,248,0.42);}
    .btn-sm:active{transform:translateY(2px);box-shadow:0 1px 0 #1e3a8a;}

    .flex-row{display:flex;gap:6px;align-items:center;}
    .fj-item{display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:11px;padding:6px 9px;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.07);border-radius:9px;margin-top:5px;word-break:break-all;}
    .fj-del{background:rgba(239,68,68,0.22);color:#f87171;border:1px solid rgba(239,68,68,0.35);border-radius:7px;padding:3px 8px;cursor:pointer;font-size:10px;font-weight:800;}

    /* ---- 3D HOLOGRAPHIC OUTPUT BOX (CODE + QR LASER SCAN) ---- */
    .out{margin-top:16px;padding:16px;border-radius:16px;position:relative;overflow:hidden;
      background:linear-gradient(160deg,rgba(5,10,24,0.95),rgba(10,18,40,0.95));
      border:1px solid rgba(56,189,248,0.55);text-align:center;display:none;
      box-shadow:0 16px 36px rgba(0,0,0,0.55), 0 0 26px rgba(56,189,248,0.22), inset 0 0 20px rgba(56,189,248,0.08);
      animation:outFlip .48s cubic-bezier(.16,1,.3,1) both;}
    @keyframes outFlip{0%{opacity:0;transform:perspective(700px) rotateX(-16deg) scale(.94);}100%{opacity:1;transform:perspective(700px) rotateX(0deg) scale(1);}}
    .out b{font-size:31px;letter-spacing:4px;color:#34d399;display:block;user-select:all;-webkit-user-select:all;margin:6px 0;
      text-shadow:0 0 18px rgba(52,211,153,0.65), 0 0 34px rgba(16,185,129,0.35);
      transition:transform .16s ease;}
    .out b:hover{transform:scale(1.04);}
    .qr-wrap{position:relative;display:inline-block;margin:8px auto;}
    .out img{max-width:224px;border-radius:14px;background:#fff;padding:7px;margin:0 auto;display:none;
      box-shadow:0 0 28px rgba(56,189,248,0.4), 0 12px 26px rgba(0,0,0,0.5);}
    .qr-scan{position:absolute;left:6px;right:6px;height:3px;border-radius:99px;pointer-events:none;display:none;
      background:linear-gradient(90deg,transparent,#38bdf8,#34d399,#38bdf8,transparent);
      box-shadow:0 0 14px #38bdf8;animation:qrLaser 2.2s ease-in-out infinite;}
    @keyframes qrLaser{0%,100%{top:10px;}50%{top:calc(100% - 14px);}}

    #vbtn{transition:transform .18s ease, box-shadow .18s ease;box-shadow:0 5px 0 #065f46, 0 12px 24px rgba(16,185,129,0.45);animation:vbtnPulse 2s ease-in-out infinite;}
    #vbtn:hover{transform:translateY(-2px);box-shadow:0 7px 0 #065f46, 0 16px 30px rgba(52,211,153,0.55);}
    @keyframes vbtnPulse{0%,100%{filter:brightness(1);}50%{filter:brightness(1.12);}}

    /* ---- LEADERBOARD & OWNER PANEL ---- */
    .lb{margin-top:16px;background:rgba(6,11,24,0.72);border:1px solid rgba(56,189,248,0.2);border-radius:15px;padding:13px;
      box-shadow:inset 0 1px 0 rgba(255,255,255,0.06);}
    .lb h4{margin:0 0 8px;font-size:12px;color:#7dd3fc;letter-spacing:.2px;}
    .lb-row{display:flex;justify-content:space-between;font-size:12px;padding:5px 4px;border-bottom:1px solid rgba(255,255,255,0.06);transition:background .15s, transform .15s;border-radius:6px;}
    .lb-row:hover{background:rgba(56,189,248,0.08);transform:translateX(3px);}
    .sub{font-size:12px;color:#94a3b8;text-align:center;margin-top:8px;line-height:1.48;}
    .panel{display:none;margin-bottom:15px;padding:15px;border-radius:16px;background:rgba(6,11,26,0.96);
      border:1px solid rgba(250,204,21,0.45);box-shadow:0 16px 36px rgba(0,0,0,0.6), 0 0 22px rgba(250,204,21,0.14);
      animation:outFlip .35s cubic-bezier(.16,1,.3,1) both;}
    .preview{width:100%;max-height:140px;object-fit:cover;border-radius:11px;border:1px solid rgba(56,189,248,0.35);margin-top:6px;background:#050814;}
    .row-chk{display:flex;align-items:center;gap:8px;margin-top:10px;font-size:12px;color:#cbd5e1;cursor:pointer;}
    .row-chk input{width:auto;margin:0;box-shadow:none;}
    .divider{border-top:1px solid rgba(56,189,248,0.2);margin:14px 0 8px;padding-top:10px;}
    .owner-foot{margin-top:16px;padding-top:12px;border-top:1px solid rgba(56,189,248,0.2);text-align:center;font-size:11px;color:#94a3b8;}
    .owner-foot a{color:#38bdf8;text-decoration:none;font-weight:800;text-shadow:0 0 10px rgba(56,189,248,0.4);}
    .adm-out{margin-top:8px;padding:11px;border-radius:12px;background:#070d20;border:1px solid rgba(56,189,248,0.35);text-align:center;display:none;}
    .adm-out b{font-size:22px;color:#34d399;letter-spacing:3px;display:block;user-select:all;text-shadow:0 0 12px rgba(52,211,153,0.5);}
    .adm-out img{max-width:190px;background:#fff;padding:5px;border-radius:10px;margin:6px auto;display:none;}

    @media (prefers-reduced-motion: reduce){
      *,*::before,*::after{animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important;}
      .cyber-grid,#bg3d{display:none;}
    }
    </style></head><body>
    <canvas id="bg3d"></canvas>
    <div class="cyber-grid"></div>
    <div class="orb orb-1"></div>
    <div class="orb orb-2"></div>
    <div class="orb orb-3"></div>
    <div class="scene"><div class="card" id="tiltCard">
      <div class="top">
        <div class="brand-wrap">
          <div class="cube-stage" aria-hidden="true">
            <div class="cube3d">
              <i class="f1"></i><i class="f2"></i><i class="f3"></i><i class="f4"></i><i class="f5"></i><i class="f6"></i>
            </div>
          </div>
          <div class="title">✦ ${botname}</div>
        </div>
        <div class="top-right">
          <div class="badge">${mainConnected ? '● ONLINE' : '🟡 PORTAL LIVE'}</div>
          <button class="menu-btn" onclick="toggleAdminGate()">⚙️ Menu</button>
        </div>
      </div>

      <!-- PASSWORD-LOCKED OWNER MENU (Main Bot Pairing + Settings + ForceJoin) -->
      <div class="panel" id="adminGate">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <div style="font-size:13px;font-weight:800;color:#fde047;">🔐 Owner Control Panel</div>
          <button onclick="toggleAdminGate()" style="background:none;border:none;color:#94a3b8;font-size:14px;cursor:pointer;">✕</button>
        </div>
        <div id="passBox">
          <label>Owner Menu Password</label>
          <input type="password" id="adminPass" placeholder="Password likhein..." onkeydown="if(event.key==='Enter')unlockAdmin()">
          <button class="btn btn-gold" onclick="unlockAdmin()">🔓 Unlock Owner Menu</button>
          <div class="sub" id="authErr" style="color:#f87171;"></div>
        </div>
        <div id="adminForm" style="display:none;">
          <!-- Main Bot Owner Login -->
          <div style="padding:10px;border-radius:10px;background:rgba(56,189,248,0.08);border:1px solid rgba(56,189,248,0.35);margin-bottom:10px;">
            <div style="font-size:12px;font-weight:800;color:#7dd3fc;">🤖 Main Bot Session (Owner: +${ownerNum})</div>
            <div class="sub" id="mainStat" style="text-align:left;margin:4px 0 8px;">Status: ${mainConnected ? '🟢 Connected' : '🟡 Not paired'}</div>
            <div class="flex-row">
              <button class="btn-sm" style="flex:1;" onclick="pairMain('code')">🔐 Pair Main Code</button>
              <button class="btn-sm" style="background:linear-gradient(135deg,#2563eb,#4f46e5);flex:1;" onclick="pairMain('qr')">📱 Main QR</button>
            </div>
            <div class="adm-out" id="mainOut">
              <b id="mainCode" style="cursor:pointer;" onclick="copyCodeText(this)" title="Tap to copy"></b>
              <img id="mainQr" alt="Main QR">
              <div class="sub" id="mainMsg"></div>
            </div>
          </div>

          <div class="divider">
            <img id="curBanner" class="preview" src="/api/banner" alt="Bot Banner">
            <label>🖼️ Upload Bot Menu Banner (JPG/PNG)</label>
            <input type="file" id="fBanner" accept="image/*">
            <label>👤 Upload Bot Profile DP (Optional)</label>
            <input type="file" id="fDp" accept="image/*">
            <label>🤖 Bot Name</label>
            <input id="sBotName" placeholder="Abdul MD">
            <label>👑 Owner Name</label>
            <input id="sOwnerName" placeholder="Abdul MD">
            <label>📝 Bot Description</label>
            <textarea id="sDesc" placeholder="Bot ki description likhein..."></textarea>
            <label>💬 Bot WhatsApp Bio / About</label>
            <input id="sBio" placeholder="Bot bio / status...">
            <label>🔖 Menu Footer</label>
            <input id="sFooter" placeholder="✦ Powered by Abdul MD ✨">
            <label>📢 Menu Promo Line</label>
            <input id="sPromo" placeholder="Promo text...">
            <label>🎵 Menu Music URL (Direct MP3)</label>
            <input id="sMusic" placeholder="https://qu.ax/xxxxxx.mp3">
            <label class="row-chk"><input type="checkbox" id="sAudioOn"> 🎵 Menu ke sath MP3 Song bhejein</label>
            <button class="btn btn-gold" id="saveBtn" onclick="saveSettings()">💾 Save & Apply Bot Settings</button>
            <div class="sub" id="saveMsg"></div>
          </div>

          <div class="divider">
            <div style="font-size:12px;font-weight:800;color:#7dd3fc;">📢 ForceJoin Channels & Groups (Site Gate + Auto-Follow)</div>
            <label class="row-chk"><input type="checkbox" id="fjEnChk" onchange="fjAction('toggle', this.checked)"> Enable ForceJoin Gate & Auto-Follow</label>
            <label>Channel Link ya @newsletter JID Add Karein</label>
            <div class="flex-row">
              <input id="fjChIn" placeholder="https://whatsapp.com/channel/...">
              <button class="btn-sm" onclick="fjAction('add_channel', document.getElementById('fjChIn').value)">+ Add</button>
            </div>
            <div id="fjChList"></div>

            <label>Group Invite Link Add Karein</label>
            <div class="flex-row">
              <input id="fjGcIn" placeholder="https://chat.whatsapp.com/...">
              <button class="btn-sm" onclick="fjAction('add_group', document.getElementById('fjGcIn').value)">+ Add</button>
            </div>
            <div id="fjGcList"></div>
            <div class="sub" id="fjMsg"></div>
          </div>
        </div>
      </div>

      <div class="grid">
        <div class="box"><small>⏱️ Uptime</small><b>${upMin}m</b></div>
        <div class="box"><small>🖥️ Connected</small><b id="totSlots">${totalUsed}/${totalCap}</b></div>
        <div class="box"><small>🤖 Main Bot</small><b style="color:${mainConnected ? '#34d399' : '#facc15'}">${mainConnected ? 'ONLINE' : 'OFFLINE'}</b></div>
      </div>

      <label>🖥️ Pairing Server Chunein (10 Independent Servers × 50 Slots = 500 Total)</label>
      <div class="srv-grid" id="srvGrid"></div>

      ${hasChannelGate ? `
      <div class="gate" id="fjGateBox">
        <div class="gate-title">📢 Step 1: Official WhatsApp Channel Follow Karein (Required)</div>
        ${gateChannelsHtml}
        <label class="row-chk" style="margin-top:8px;color:#e2e8f0;font-weight:700;">
          <input type="checkbox" id="fjConfirm"> ✅ Maine upar diya gaya channel follow kar liya hai (pairing par auto-follow bhi hoga)
        </label>
      </div>` : ''}

      <div class="tabs">
        <button class="tab active" id="t-code" onclick="setMode('code')">🔐 Link with Code</button>
        <button class="tab" id="t-qr" onclick="setMode('qr')">📱 Scan QR Code</button>
      </div>
      <label id="phLbl">WhatsApp Number (Country Code ke sath — spaces/+ auto-clean ho jate hain)</label>
      <input id="ph" placeholder="923XXXXXXXXX">
      <label>Referral Code (Optional — e.g. ABDUL-1A2B3C)</label>
      <input id="rf" placeholder="ABDUL-XXXXXX">
      <button class="btn" id="go" onclick="pair()">🔐 Pairing Code Banayein (Server 1)</button>
      <div class="out" id="out">
        <div id="olbl" style="font-size:11px;color:#94a3b8;margin-bottom:4px;letter-spacing:.6px;font-weight:700;">AAP KA PAIRING CODE</div>
        <b id="code" style="cursor:pointer;" onclick="copyCodeText(this)" title="Tap to copy"></b>
        <div class="qr-wrap">
          <img id="qrimg" alt="QR Code">
          <div class="qr-scan" id="qrScan"></div>
        </div>
        <div class="sub" id="msg"></div>
        <a id="vbtn" href="/s${ownerNum}" target="_blank" rel="noopener" style="display:none;margin-top:11px;padding:12px 14px;border-radius:12px;background:linear-gradient(135deg,#10b981,#059669);color:#fff;font-weight:900;font-size:13px;text-decoration:none;text-align:center;">✅ Verify Your Number (+${ownerNum})</a>
      </div>
      <div class="lb"><h4>🏆 Top Valid Referrers (${c.minRefs} Valid = Premium)</h4>${topHtml}</div>
      <div class="owner-foot">
        ✦ <b>${botname}</b> • Official Owner: <a href="https://wa.me/${ownerNum}" target="_blank" rel="noopener">+${ownerNum} (WhatsApp)</a>
      </div>
    </div></div><script>
    let mode='code', pollTimer=null, savedPass='', selectedServer=1;
    const hasChannelGate = ${hasChannelGate ? 'true' : 'false'};

    /* ---- 3D ENGINE: PERSPECTIVE STARFIELD + WIREFRAME OCTAHEDRONS + PARTICLE BURST + CARD TILT ---- */
    const burstParticles = [];
    function spawnBurst(x, y, count){
      const colors = ['#38bdf8','#34d399','#a855f7','#facc15','#60a5fa'];
      for(let i=0;i<(count||42);i++){
        const ang = Math.random()*Math.PI*2;
        const spd = 2 + Math.random()*5.5;
        burstParticles.push({
          x: x || window.innerWidth/2,
          y: y || window.innerHeight/2,
          vx: Math.cos(ang)*spd,
          vy: Math.sin(ang)*spd - 1.5,
          life: 1,
          decay: 0.018 + Math.random()*0.02,
          size: 2.2 + Math.random()*3.2,
          clr: colors[i % colors.length]
        });
      }
    }

    (function init3DStage(){
      const cv = document.getElementById('bg3d');
      if(!cv || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const ctx = cv.getContext('2d');
      if(!ctx) return;
      let W = 0, H = 0, dpr = Math.min(window.devicePixelRatio || 1, 2);
      function resize(){
        W = window.innerWidth; H = window.innerHeight;
        cv.width = Math.floor(W*dpr); cv.height = Math.floor(H*dpr);
        ctx.setTransform(dpr,0,0,dpr,0,0);
      }
      resize();
      window.addEventListener('resize', resize);

      const STAR_COUNT = W < 600 ? 65 : 110;
      const stars = [];
      for(let i=0;i<STAR_COUNT;i++){
        stars.push({
          x: (Math.random()-0.5)*1400,
          y: (Math.random()-0.5)*1400,
          z: Math.random()*1100 + 80,
          clr: i%3===0 ? '#38bdf8' : i%3===1 ? '#a855f7' : '#34d399'
        });
      }

      // Floating 3D wireframe octahedrons in deep space
      const shapes = [
        { x:-240, y:-160, z:520, r:46, rx:0, ry:0, sx:0.008, sy:0.012, clr:'rgba(56,189,248,0.32)' },
        { x:260, y:140, z:620, r:58, rx:1, ry:2, sx:0.006, sy:-0.01, clr:'rgba(168,85,247,0.28)' },
        { x:200, y:-220, z:760, r:42, rx:2, ry:1, sx:-0.009, sy:0.007, clr:'rgba(52,211,153,0.26)' }
      ];
      const octVerts = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
      const octEdges = [[0,2],[0,3],[0,4],[0,5],[1,2],[1,3],[1,4],[1,5],[2,4],[4,3],[3,5],[5,2]];

      let camX = 0, camY = 0, targetCamX = 0, targetCamY = 0;
      window.addEventListener('pointermove', (e)=>{
        targetCamX = ((e.clientX / Math.max(1, W)) - 0.5) * 90;
        targetCamY = ((e.clientY / Math.max(1, H)) - 0.5) * 70;
      }, { passive: true });

      function drawShape(sh){
        sh.rx += sh.sx; sh.ry += sh.sy;
        const cx = Math.cos(sh.rx), sx = Math.sin(sh.rx);
        const cy = Math.cos(sh.ry), sy = Math.sin(sh.ry);
        const pts = octVerts.map(v=>{
          let x = v[0]*sh.r, y = v[1]*sh.r, z = v[2]*sh.r;
          const y1 = y*cx - z*sx, z1 = y*sx + z*cx;
          const x2 = x*cy + z1*sy, z2 = -x*sy + z1*cy;
          const pz = sh.z + z2;
          const sc = 420 / Math.max(80, pz);
          return [W/2 + (sh.x - camX*0.7 + x2)*sc, H/2 + (sh.y - camY*0.7 + y1)*sc];
        });
        ctx.strokeStyle = sh.clr;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        for(let i=0;i<octEdges.length;i++){
          const a = pts[octEdges[i][0]], b = pts[octEdges[i][1]];
          ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
        }
        ctx.stroke();
      }

      function frame(){
        ctx.clearRect(0,0,W,H);
        camX += (targetCamX - camX)*0.05;
        camY += (targetCamY - camY)*0.05;

        const projected = [];
        for(let i=0;i<stars.length;i++){
          const s = stars[i];
          s.z -= 1.35;
          if(s.z <= 40){
            s.x = (Math.random()-0.5)*1400;
            s.y = (Math.random()-0.5)*1400;
            s.z = 1150;
          }
          const k = 360 / s.z;
          const px = W/2 + (s.x - camX)*k;
          const py = H/2 + (s.y - camY)*k;
          if(px < -20 || px > W+20 || py < -20 || py > H+20) continue;
          const alpha = Math.min(0.9, (1 - s.z/1180) * 1.15);
          const rad = Math.max(0.7, (1 - s.z/1180) * 2.6);
          ctx.globalAlpha = alpha;
          ctx.fillStyle = s.clr;
          ctx.beginPath();
          ctx.arc(px, py, rad, 0, Math.PI*2);
          ctx.fill();
          if(projected.length < 36) projected.push({ px, py, alpha });
        }

        // Subtle 3D constellation links
        ctx.lineWidth = 0.7;
        for(let i=0;i<projected.length;i++){
          for(let j=i+1;j<projected.length;j++){
            const dx = projected[i].px - projected[j].px;
            const dy = projected[i].py - projected[j].py;
            const dist = dx*dx + dy*dy;
            if(dist < 14000){
              ctx.globalAlpha = (1 - dist/14000) * 0.16;
              ctx.strokeStyle = '#38bdf8';
              ctx.beginPath();
              ctx.moveTo(projected[i].px, projected[i].py);
              ctx.lineTo(projected[j].px, projected[j].py);
              ctx.stroke();
            }
          }
        }

        ctx.globalAlpha = 1;
        for(let i=0;i<shapes.length;i++) drawShape(shapes[i]);

        // Celebratory particle bursts
        for(let i=burstParticles.length-1;i>=0;i--){
          const p = burstParticles[i];
          p.x += p.vx; p.y += p.vy; p.vy += 0.12; p.vx *= 0.985;
          p.life -= p.decay;
          if(p.life <= 0){ burstParticles.splice(i,1); continue; }
          ctx.globalAlpha = p.life;
          ctx.fillStyle = p.clr;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size*p.life, 0, Math.PI*2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
        requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);

      // Interactive 3D tilt + holographic specular glare on the main card
      const card = document.getElementById('tiltCard');
      if(card){
        const resetTilt = ()=>{ card.style.transform = 'rotateX(0deg) rotateY(0deg)'; };
        card.addEventListener('pointermove', (e)=>{
          if(e.pointerType === 'touch') return;
          const gateOpen = document.getElementById('adminGate')?.style.display === 'block';
          const tag = document.activeElement?.tagName;
          if(gateOpen || tag === 'INPUT' || tag === 'TEXTAREA'){ resetTilt(); return; }
          const r = card.getBoundingClientRect();
          const px = (e.clientX - r.left) / r.width;
          const py = (e.clientY - r.top) / r.height;
          card.style.setProperty('--mx', (px*100).toFixed(1)+'%');
          card.style.setProperty('--my', (py*100).toFixed(1)+'%');
          const ry = (px - 0.5) * 7.5;
          const rx = (0.5 - py) * 7.5;
          card.style.transform = 'rotateX('+rx.toFixed(2)+'deg) rotateY('+ry.toFixed(2)+'deg)';
        }, { passive: true });
        card.addEventListener('pointerleave', resetTilt, { passive: true });
      }
    })();

    function setQrLaser(show){
      const sc = document.getElementById('qrScan');
      if(sc) sc.style.display = show ? 'block' : 'none';
    }

    async function loadServers(){
      try{
        const r=await fetch('/api/servers');
        const d=await r.json();
        if(!d.ok) return;
        const tot=document.getElementById('totSlots');
        if(tot) tot.textContent=d.totalUsed+'/'+d.totalCapacity;
        const list=d.servers||[];
        const cur=list.find(s=>s.id===selectedServer);
        if(cur && (cur.full || !cur.healthy)){
          const open=list.find(s=>!s.full && s.healthy) || list.find(s=>!s.full);
          if(open) selectedServer=open.id;
        }
        const g=document.getElementById('srvGrid');
        g.innerHTML=list.map(s=>{
          const act=s.id===selectedServer;
          const pct=Math.min(100,Math.round((s.used/s.max)*100));
          const clr=s.full?'#ef4444':!s.healthy?'#f59e0b':s.used>=40?'#f59e0b':'#34d399';
          const status=s.full?'FULL':!s.healthy?'BUSY':s.used>=40?'HIGH':'OPEN';
          return '<button type="button" class="srv-btn'+(act?' active':'')+(s.full?' full':'')+'" onclick="pickServer('+s.id+')">'+
            '<div class="srv-top"><span>🖥️ '+s.name+(act?' ✓':'')+'</span><span style="color:'+clr+';font-size:10px;">● '+status+'</span></div>'+
            '<div class="srv-sub"><span>Connected</span><b style="color:'+clr+'">'+s.used+' / '+s.max+'</b></div>'+
            '<div class="bar"><i style="width:'+pct+'%;background:'+clr+';"></i></div>'+
          '</button>';
        }).join('');
        updatePairBtn();
      }catch{}
    }
    function pickServer(id){ selectedServer=id; loadServers(); }
    function updatePairBtn(){
      const b=document.getElementById('go');
      if(!b.disabled){
        b.textContent=mode==='code'
          ? '🔐 Pairing Code Banayein (Server '+selectedServer+')'
          : '📱 QR Code Banayein (Server '+selectedServer+')';
      }
    }
    loadServers();
    setInterval(loadServers, 10000);

    function toggleAdminGate(){
      const p=document.getElementById('adminGate');
      p.style.display = p.style.display==='block' ? 'none' : 'block';
      const card = document.getElementById('tiltCard');
      if(card) card.style.transform = 'rotateX(0deg) rotateY(0deg)';
    }
    function renderFjLists(channels, groups){
      const chEl=document.getElementById('fjChList');
      const gcEl=document.getElementById('fjGcList');
      chEl.innerHTML=(channels||[]).length
        ? channels.map((u,i)=>'<div class="fj-item"><span>'+(i+1)+'. '+u+'</span><button class="fj-del" onclick="fjAction(\\'del_channel\\','+(i+1)+')">Del</button></div>').join('')
        : '<div class="sub" style="margin:4px 0;">Koi channel add nahi hai</div>';
      gcEl.innerHTML=(groups||[]).length
        ? groups.map((u,i)=>'<div class="fj-item"><span>'+(i+1)+'. '+u+'</span><button class="fj-del" onclick="fjAction(\\'del_group\\','+(i+1)+')">Del</button></div>').join('')
        : '<div class="sub" style="margin:4px 0;">Koi group add nahi hai</div>';
    }
    async function fjAction(action, val){
      const m=document.getElementById('fjMsg'); m.textContent='⏳ Updating...';
      try{
        const body={ password:savedPass, action };
        if(action==='toggle') body.enabled=!!val;
        else if(action.startsWith('add_')) body.url=val;
        else body.index=val;
        const r=await fetch('/api/admin/forcejoin',{method:'POST',headers:{'Content-Type':'application/json','X-Admin-Pass':savedPass},body:JSON.stringify(body)});
        const d=await r.json();
        m.style.color=d.ok?'#34d399':'#f87171';
        m.textContent=d.ok?'✅ Updated!':('❌ '+(d.error||'Failed'));
        if(d.channels) renderFjLists(d.channels, d.groups);
        if(d.ok && action==='add_channel') document.getElementById('fjChIn').value='';
        if(d.ok && action==='add_group') document.getElementById('fjGcIn').value='';
      }catch(e){ m.style.color='#f87171'; m.textContent='❌ '+e.message; }
    }
    async function unlockAdmin(){
      const pass=document.getElementById('adminPass').value.trim();
      const err=document.getElementById('authErr'); err.textContent='';
      try{
        const r=await fetch('/api/admin/auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:pass})});
        const d=await r.json();
        if(!d.ok){ err.textContent=d.error||'Ghalat password!'; return; }
        savedPass=pass;
        document.getElementById('passBox').style.display='none';
        document.getElementById('adminForm').style.display='block';
        const s=d.settings||{};
        document.getElementById('sBotName').value=s.botname||'';
        document.getElementById('sOwnerName').value=s.ownername||'';
        document.getElementById('sDesc').value=s.botdesc||'';
        document.getElementById('sBio').value=s.bio||'';
        document.getElementById('sFooter').value=s.footer||'';
        document.getElementById('sPromo').value=s.menuPromo||'';
        document.getElementById('sMusic').value=s.menuAudio||'';
        document.getElementById('sAudioOn').checked=!!s.menuWithAudio;
        document.getElementById('fjEnChk').checked=!!s.forceJoinEnabled;
        renderFjLists(s.channels, s.groups);
      }catch(e){ err.textContent='Error: '+e.message; }
    }
    let mainPollTimer=null;
    function copyCodeText(el){
      const txt=(el.textContent||'').replace(/[^A-Za-z0-9]/g,'');
      if(txt.length===8 && navigator.clipboard){
        navigator.clipboard.writeText(txt).then(()=>{
          const prev=el.textContent; el.textContent='✅ COPIED!';
          const rect = el.getBoundingClientRect();
          spawnBurst(rect.left + rect.width/2, rect.top + rect.height/2, 28);
          setTimeout(()=>{ el.textContent=prev; }, 1200);
        }).catch(()=>{});
      }
    }
    async function pollMainStatus(m){
      clearTimeout(mainPollTimer);
      try{
        const r=await fetch('/api/status?target=main');
        const s=await r.json();
        const cd=document.getElementById('mainCode'), qr=document.getElementById('mainQr'), msg=document.getElementById('mainMsg'), ms=document.getElementById('mainStat');
        if(s.status==='connected'){
          qr.style.display='none'; cd.textContent='✅ CONNECTED!';
          msg.textContent='Mubarak ho! Main Bot (+'+(s.phone||'${ownerNum}')+') kamyabi se connect ho gaya hai!';
          if(ms) ms.textContent='Status: 🟢 Connected';
          spawnBurst(window.innerWidth/2, window.innerHeight/3, 55);
          return;
        }
        if(s.status==='logging_in'){
          msg.textContent='🔄 Logging in... 5-10 second intezar karein, auto-connect ho raha hai!';
        } else if(m==='qr' && s.qrDataUrl){
          qr.src=s.qrDataUrl; qr.style.display='block';
        } else if(s.status==='failed' || s.status==='logged_out'){
          qr.style.display='none'; cd.textContent='❌';
          msg.textContent=s.lastError||'Pairing expire/close ho gayi. Dobara try karein.';
          return;
        }
        mainPollTimer=setTimeout(()=>pollMainStatus(m), 2500);
      }catch{ mainPollTimer=setTimeout(()=>pollMainStatus(m), 3500); }
    }
    async function pairMain(m){
      clearTimeout(mainPollTimer);
      const out=document.getElementById('mainOut'), cd=document.getElementById('mainCode'), qr=document.getElementById('mainQr'), msg=document.getElementById('mainMsg');
      out.style.display='block'; cd.textContent='⏳'; qr.style.display='none'; msg.textContent='Main Bot session start ho raha hai...';
      try{
        const r=await fetch('/api/admin/main/pair',{method:'POST',headers:{'Content-Type':'application/json','X-Admin-Pass':savedPass},body:JSON.stringify({password:savedPass,mode:m})});
        const d=await r.json();
        if(d.ok){
          if(d.alreadyLinked){ cd.textContent='✅ CONNECTED'; msg.textContent='Main Bot pehle se connected hai!'; spawnBurst(window.innerWidth/2, window.innerHeight/3, 40); }
          else if(d.mode==='qr' && d.qrDataUrl){ cd.textContent=''; qr.src=d.qrDataUrl; qr.style.display='block'; msg.textContent='Owner WhatsApp (+${ownerNum}) se QR scan karein! (QR har 20s auto-refresh hota hai)'; pollMainStatus('qr'); }
          else if(d.pairingCode){ cd.textContent=d.pairingCode.replace(/(.{4})(.{4})/,'$1-$2'); msg.textContent='Code tap kar ke copy karein -> WhatsApp -> Linked Devices -> Link with phone number mein daalein!'; pollMainStatus('code'); }
        } else { cd.textContent='❌'; msg.textContent=d.error||'Failed'; }
      }catch(e){ cd.textContent='❌'; msg.textContent=e.message; }
    }
    function fileToB64(input){
      return new Promise((res)=>{
        const f=input.files&&input.files[0]; if(!f) return res('');
        const fr=new FileReader(); fr.onload=()=>res(fr.result||''); fr.onerror=()=>res(''); fr.readAsDataURL(f);
      });
    }
    async function saveSettings(){
      const btn=document.getElementById('saveBtn'), msg=document.getElementById('saveMsg');
      btn.disabled=true; btn.textContent='⏳ Saving...'; msg.textContent='';
      const bannerBase64=await fileToB64(document.getElementById('fBanner'));
      const dpBase64=await fileToB64(document.getElementById('fDp'));
      const payload={
        password:savedPass,
        botname:document.getElementById('sBotName').value,
        ownername:document.getElementById('sOwnerName').value,
        botdesc:document.getElementById('sDesc').value,
        bio:document.getElementById('sBio').value,
        footer:document.getElementById('sFooter').value,
        menuPromo:document.getElementById('sPromo').value,
        menuAudio:document.getElementById('sMusic').value,
        menuWithAudio:document.getElementById('sAudioOn').checked,
        bannerBase64, dpBase64
      };
      try{
        const r=await fetch('/api/admin/save',{method:'POST',headers:{'Content-Type':'application/json','X-Admin-Pass':savedPass},body:JSON.stringify(payload)});
        const d=await r.json();
        msg.style.color=d.ok?'#34d399':'#f87171';
        msg.textContent=d.ok?('✅ '+d.message):('❌ '+(d.error||'Save failed'));
        if(d.ok && bannerBase64){
          document.getElementById('curBanner').src='/api/banner?t='+Date.now();
          document.getElementById('fBanner').value='';
        }
        if(d.ok && dpBase64) document.getElementById('fDp').value='';
      }catch(e){ msg.style.color='#f87171'; msg.textContent='❌ '+e.message; }
      btn.disabled=false; btn.textContent='💾 Save & Apply Bot Settings';
    }
    function setMode(m){
      mode=m;
      document.getElementById('t-code').className='tab'+(m==='code'?' active':'');
      document.getElementById('t-qr').className='tab'+(m==='qr'?' active':'');
      const phLbl=document.getElementById('phLbl'), phIn=document.getElementById('ph');
      if(phLbl && phIn){
        if(m==='qr'){
          phLbl.textContent='WhatsApp Number (Optional — QR scan mein khali chhor sakte hain)';
          phIn.placeholder='Optional (e.g. 923XXXXXXXXX)';
        } else {
          phLbl.textContent='WhatsApp Number (Country Code ke sath — spaces/+ auto-clean ho jate hain)';
          phIn.placeholder='923XXXXXXXXX';
        }
      }
      updatePairBtn();
    }
    async function pollStatus(target, phone){
      clearTimeout(pollTimer);
      try{
        const r=await fetch('/api/status?target='+encodeURIComponent(target)+'&phone='+encodeURIComponent(phone));
        const s=await r.json();
        const m=document.getElementById('msg'), q=document.getElementById('qrimg'), c=document.getElementById('code'), vb=document.getElementById('vbtn');
        if(s.status==='connected'){
          q.style.display='none'; setQrLaser(false);
          if(s.verified===false){
            c.textContent='🔐 VERIFY NUMBER'; c.style.display='block';
            m.textContent='Bot Server '+(s.serverId||selectedServer)+' par connect ho gaya hai! Use karne se pehle neeche button par click kar ke VERIFY message bhejein — foren reply milte hi bot unlock ho jayega.';
            if(vb){ vb.href=s.verifyUrl||('/s${ownerNum}/'+encodeURIComponent(s.phone||phone||'')); vb.style.display='block'; }
            loadServers();
            pollTimer=setTimeout(()=>pollStatus(target, s.phone||phone),3000);
            return;
          }
          c.textContent='✅ CONNECTED & VERIFIED!'; c.style.display='block';
          if(vb) vb.style.display='none';
          m.textContent='Mubarak ho! Number verified hai aur Full Bot Server '+(s.serverId||selectedServer)+' par active ho gaya hai — WhatsApp par .menu bhej kar test karein!';
          spawnBurst(window.innerWidth/2, window.innerHeight/2, 65);
          loadServers();
          return;
        }
        if(s.status==='logging_in'){
          q.style.display='none'; setQrLaser(false);
          m.textContent='🔄 Logging in... 5-10 second intezar karein, auto-connect ho raha hai!';
        } else if(s.status==='waiting_qr' && s.qrDataUrl){
          q.src=s.qrDataUrl; q.style.display='block'; setQrLaser(true);
        } else if(s.status==='failed' || s.status==='logged_out'){
          q.style.display='none'; setQrLaser(false); c.textContent='❌'; c.style.display='block';
          m.textContent=s.lastError||'Pairing expire ya close ho gayi. Dobara try karein.';
          return;
        }
        if(s.status!=='idle') pollTimer=setTimeout(()=>pollStatus(target, s.pollKey || phone),2500);
      }catch{ pollTimer=setTimeout(()=>pollStatus(target, phone),3500); }
    }
    async function pair(){
      clearTimeout(pollTimer);
      const b=document.getElementById('go'), o=document.getElementById('out'), c=document.getElementById('code'), q=document.getElementById('qrimg'), m=document.getElementById('msg'), l=document.getElementById('olbl');
      const rawPhone=document.getElementById('ph').value;
      const cleanPhone=rawPhone.replace(/\\D/g,'');
      const channelConfirmed=!hasChannelGate || !!document.getElementById('fjConfirm')?.checked;

      if(hasChannelGate && !channelConfirmed){
        o.style.display='block'; l.textContent='CHANNEL REQUIRED'; c.textContent='📢'; c.style.display='block'; q.style.display='none'; setQrLaser(false);
        m.textContent='Pehle upar diya gaya official WhatsApp Channel follow karein aur confirmation box tick karein.';
        return;
      }
      if(mode==='code' && (cleanPhone.length<10 || cleanPhone.length>15)){
        o.style.display='block'; l.textContent='INVALID NUMBER'; c.textContent='❌'; c.style.display='block'; q.style.display='none'; setQrLaser(false);
        m.textContent='Sahi WhatsApp number daalein (10-15 digits, country code ke sath).';
        return;
      }

      b.disabled=true; b.textContent=mode==='code'?'⏳ Server '+selectedServer+' par code ban raha hai...':'⏳ Server '+selectedServer+' par QR ban raha hai...';
      try{
        const r=await fetch('/api/pair',{
          method:'POST',
          headers:{'Content-Type':'application/json'},
          body:JSON.stringify({
            mode,
            phone: rawPhone,
            serverId: selectedServer,
            refCode: document.getElementById('rf').value,
            channelConfirmed
          })
        });
        const d=await r.json(); const vb=document.getElementById('vbtn'); if(vb) vb.style.display='none'; o.style.display='block'; c.style.display='none'; q.style.display='none'; setQrLaser(false);
        if(d.ok){
          const assigned = d.assignedServerId || d.serverId || selectedServer;
          const reassignNote = d.reassigned ? (' (Auto-assigned to Server '+assigned+')') : '';
          if(d.alreadyLinked){
            l.textContent='SERVER '+assigned;
            if(d.verified===false){
              c.textContent='🔐 VERIFY NUMBER'; c.style.display='block';
              m.textContent='Bot connected hai! Use karne se pehle neeche button par click kar ke VERIFY message bhejein.';
              if(vb){ vb.href=d.verifyUrl||('/s${ownerNum}/'+encodeURIComponent(d.phone||cleanPhone||'')); vb.style.display='block'; }
              pollStatus('sub', d.pollKey || d.phone || cleanPhone);
            } else {
              c.textContent='✅ CONNECTED & VERIFIED!'; c.style.display='block';
              m.textContent='Bot pehle se connected aur verified hai — .menu bhej kar test karein!';
              spawnBurst(window.innerWidth/2, window.innerHeight/2, 55);
            }
          } else if(d.mode==='qr' && d.qrDataUrl){
            l.textContent='SCAN QR CODE — SERVER '+assigned+reassignNote; q.src=d.qrDataUrl; q.style.display='block'; setQrLaser(true);
            m.textContent='WhatsApp -> Linked Devices -> Link a Device se scan karein!';
            pollStatus('sub', d.pollKey || d.phone || cleanPhone);
          } else if(d.pairingCode){
            l.textContent='PAIRING CODE — SERVER '+assigned+reassignNote+' (TAP TO COPY)';
            c.textContent=d.pairingCode.replace(/(.{4})(.{4})/,'$1-$2'); c.style.display='block';
            m.textContent = '🔑 Code screen par ready hai! Tap kar ke copy karein aur WhatsApp -> Linked Devices -> Link with phone number mein enter karein.';
            spawnBurst(window.innerWidth/2, window.innerHeight/2, 32);
            pollStatus('sub', d.pollKey || d.phone || cleanPhone);
          }
          loadServers();
        } else {
          l.textContent='ERROR ('+(d.code||'FAILED')+')'; c.textContent='❌'; c.style.display='block';
          m.textContent=d.error||'Masla aa gaya, dobara try karein.';
        }
      }catch(e){
        o.style.display='block'; l.textContent='NETWORK ERROR'; c.textContent='❌'; c.style.display='block'; setQrLaser(false);
        m.textContent='Server se rabta nahi ho saka: '+e.message;
      }
      b.disabled=false; updatePairBtn();
    }
    </script></body></html>`

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(html)
  })

  server.listen(port, '0.0.0.0', () => {
    console.log(`[RAILWAY] ${config.botName} 10-Server Pairing Portal live on port ${port}`)
  })
  server.on('error', (err) => console.log('[RAILWAY] Server warning:', err.message))
}

module.exports = { startRailwayServer }
