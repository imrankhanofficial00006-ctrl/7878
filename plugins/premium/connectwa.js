// cr: Abdul MD
'use strict'
const subbot = require('../../lib/subbot.js')

module.exports = {
  name: 'connectwa',
  command: ['connectwa', 'pairwa', 'botconnect'],
  category: 'premium',
  emoji: '🔗',
  desc: 'Apna WhatsApp Abdul MD se Pairing Code ke zariye connect karein',
  usage: '<number_with_country_code>',
  run: async ({ sock, sender, args, prefix, reply }) => {
    const p = prefix || '.'
    const num = (args[0] || '').trim()
    if (!num) {
      return reply(`Apna WhatsApp number country code ke sath likhein (baghair +).\nMisaal: *${p}connectwa 923XXXXXXXXX*`)
    }
    await reply('⏳ *Pairing code tayar ho raha hai...* Thora intezar karein.')
    const res = await subbot.startConnect(sender, num, sock, { mode: 'code' })
    if (!res.ok) return reply('❌ ' + res.error)

    if (res.alreadyLinked) {
      return reply(`✅ *+${res.phone}* pehle se Server ${res.serverId || 1} par connected hai!`)
    }

    const codeFmt = res.pairingCode
      ? String(res.pairingCode).replace(/(.{4})(.{4})/, '$1-$2')
      : '-'

    return reply([
      '╭───「 🔐 *WHATSAPP PAIRING CODE* 」───╮',
      `│ 📱 *Number* : +${res.phone}`,
      `│ 🖥️ *Server* : Server ${res.serverId || 1}`,
      `│ 🔑 *Code*   : *${codeFmt}*`,
      `│ ⏱️ *Rule*   : *${res.connectDays} din* connected rahein`,
      '├─────────────────────────────────────┤',
      '│ 1. WhatsApp → *Linked Devices*',
      '│ 2. *Link a Device* → *Link with phone number*',
      `│ 3. Ye code daalein: *${codeFmt}*`,
      '╰─────────────────────────────────────╯'
    ].join('\n'))
  }
}
