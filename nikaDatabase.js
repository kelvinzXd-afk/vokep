const TelegramBot = require('node-telegram-bot-api');
const { Octokit } = require('@octokit/rest');
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const yts = require('yt-search');
const config = require('./settings/config');

const bot = new TelegramBot(config.TELEGRAM_TOKEN, { polling: true });
const octokit = new Octokit({ auth: config.GITHUB_TOKEN });

const REPORT_GROUP_ID = '-1002999313018';
const PROTECTED_IDS = new Set(['7629172970']);

const afkUsers = new Map();

function loadRoles() {
    if (!fs.existsSync(config.ROLES_FILE)) {
        const defaultRoles = {
            owner: [config.TELEGRAM_ID],
            moderator: [],
            partner: [],
            reseller: []
        };
        fs.writeFileSync(config.ROLES_FILE, JSON.stringify(defaultRoles, null, 2));
        return defaultRoles;
    }
    return JSON.parse(fs.readFileSync(config.ROLES_FILE));
}

function saveRoles(roles) {
    fs.writeFileSync(config.ROLES_FILE, JSON.stringify(roles, null, 2));
}

let roles = loadRoles();

function hasAccess(userId, allowedRoles = []) {
    if (userId === config.TELEGRAM_ID.toString()) return true;
    if (allowedRoles.includes('owner') && roles.owner.includes(userId)) return true;
    if (allowedRoles.includes('moderator') && roles.moderator.includes(userId)) return true;
    if (allowedRoles.includes('partner') && roles.partner.includes(userId)) return true;
    if (allowedRoles.includes('reseller') && roles.reseller.includes(userId)) return true;
    return false;
}

function formatTimeDiff(start, end) {
    const diff = Math.abs(end - start) / 1000;
    const hours = Math.floor(diff / 3600);
    const minutes = Math.floor((diff % 3600) / 60);
    const seconds = Math.floor(diff % 60);
    return `${hours} jam - ${minutes} menit - ${seconds} detik`;
}

function isUserAFK(userId) {
    return afkUsers.has(userId.toString());
}

function removeAFK(userId) {
    return afkUsers.delete(userId.toString());
}

async function safeDelete(chatId, messageId) {
    try {
        await bot.deleteMessage(chatId, messageId);
    } catch (e) {}
}

async function safeEditClear(chatId, messageId, text = '🗑️ <i>Pesan dihapus...</i>') {
    try {
        await bot.editMessageText(text, {
            chat_id: chatId,
            message_id: messageId,
            parse_mode: 'HTML'
        });
        setTimeout(() => safeDelete(chatId, messageId), 3000);
    } catch (e) {
        await safeDelete(chatId, messageId);
    }
}

async function sendReport(msg, command) {
    try {
        const userName = msg.from.first_name + (msg.from.last_name ? ' ' + msg.from.last_name : '');
        const username = msg.from.username ? `@${msg.from.username}` : 'No Username';
        const waktu = new Date().toLocaleString('id-ID');
        const report = `
📋 <b>LAPORAN COMMAND</b>

👤 <b>User:</b> ${userName}
🆔 <b>ID:</b> <code>${msg.from.id}</code>
📱 <b>Username:</b> ${username}
🛠️ <b>Command:</b> ${command}
⏰ <b>Waktu:</b> ${waktu}
`;
        await bot.sendMessage(REPORT_GROUP_ID, report, { parse_mode: 'HTML' });
    } catch (error) {
        console.error('Gagal kirim laporan:', error);
    }
}

const groupInviteLinks = new Map();

async function deleteMessage(chatId, messageId) {
    try {
        await bot.deleteMessage(chatId, messageId);
    } catch (err) {}
}

bot.on('chat_member', async (ctx) => {
    const chatId = ctx.chat.id;
    if (!groupInviteLinks.has(chatId.toString())) return;
    
    const newChatMember = ctx.new_chat_member;
    const oldChatMember = ctx.old_chat_member;
    
    const wasNotMember = !oldChatMember || oldChatMember.status === 'left' || oldChatMember.status === 'kicked';
    const isNowMember = newChatMember.status === 'member' || newChatMember.status === 'administrator' || newChatMember.status === 'creator';
    
    if (wasNotMember && isNowMember) {
        const joinedUser = newChatMember.user;
        const username = joinedUser.username || `${joinedUser.first_name} ${joinedUser.last_name || ''}`;
        
        try {
            const chatMember = await bot.getChatMember(chatId, joinedUser.id);
            const usedInviteLink = chatMember.invite_link;
            
            if (usedInviteLink && groupInviteLinks.has(chatId.toString())) {
                const linkData = groupInviteLinks.get(chatId.toString());
                if (linkData.link === usedInviteLink && linkData.messageId) {
                    await deleteMessage(chatId, linkData.messageId);
                    groupInviteLinks.delete(chatId.toString());
                }
            }
        } catch (err) {}
    }
});

bot.onText(/^\/reqlink(?:@\w+)?(?:\s+@?(\w+))?$/i, async (msg, match) => {
    const chatId = msg.chat.id;
    const userId = msg.from.id.toString();
    
    if (msg.chat.type === 'private') {
        return bot.sendMessage(chatId, '❌ Command ini hanya bisa dipakai di grup.');
    }
    
    try {
        const chatMember = await bot.getChatMember(chatId, userId);
        const isAdmin = ['creator', 'administrator'].includes(chatMember.status);
        
        if (!isAdmin) {
            return bot.sendMessage(chatId, '❌ Cuma admin grup yang bisa pake command ini.', {
                reply_to_message_id: msg.message_id
            });
        }
    } catch (err) {
        return bot.sendMessage(chatId, '❌ Gagal verifikasi status admin.', {
            reply_to_message_id: msg.message_id
        });
    }
    
    let targetUsername = match && match[1] ? match[1] : null;
    
    if (!targetUsername) {
        return bot.sendMessage(chatId, '⚠️ Cara pake: `/reqlink @username`', {
            parse_mode: 'Markdown',
            reply_to_message_id: msg.message_id
        });
    }
    
    try {
        const inviteLink = await bot.createChatInviteLink(chatId, {
            name: `Link untuk @${targetUsername}`,
            expire_date: Math.floor(Date.now() / 1000) + 86400,
            member_limit: 1
        });
        
        const sentMessage = await bot.sendMessage(chatId,
            `🔗 **Link undangan untuk @${targetUsername}**\n\n` +
            `Link: \`${inviteLink.invite_link}\`\n` +
            `⏰ Expired: 24 jam\n` +
            `👥 Limit: 1 orang\n\n` +
            `⚠️ *Pesan ini akan otomatis dihapus setelah @${targetUsername} join.*`,
            { parse_mode: 'Markdown' }
        );
        
        groupInviteLinks.set(chatId.toString(), {
            link: inviteLink.invite_link,
            messageId: sentMessage.message_id,
            targetUsername: targetUsername,
            adminId: userId
        });
        
    } catch (err) {
        bot.sendMessage(chatId, '❌ Gagal bikin link. Cek permission bot: bot harus jadi admin dengan izin "Invite Users".', {
            reply_to_message_id: msg.message_id
        });
    }
});

bot.onText(/\/afk(?:\s+(.+))?$/i, async (msg, match) => {
    const chatId = msg.chat.id;
    const userId = msg.from.id.toString();
    const username = msg.from.username || msg.from.first_name;
    const reason = match && match[1] ? match[1].trim() : 'Tanpa alasan';
    
    if (msg.chat.type === 'private') {
        sendReport(msg, '/afk');
    }
    
    if (afkUsers.has(userId)) {
        removeAFK(userId);
    }
    
    const afkData = {
        userId: userId,
        username: username,
        reason: reason,
        startTime: new Date(),
        groupId: chatId,
        fullName: msg.from.first_name + (msg.from.last_name ? ' ' + msg.from.last_name : '')
    };
    
    afkUsers.set(userId, afkData);
    
    await bot.sendMessage(chatId,
        `😴 <b>@${username} Sekarang Sedang AFK</b>\n` +
        `🗒️ <b>Alasan:</b> ${reason}\n\n` +
        `<i>Status AFK akan otomatis terhapus ketika kembali mengirim pesan</i>`,
        {
            parse_mode: 'HTML',
            reply_to_message_id: msg.message_id
        }
    );
    
    console.log(`AFK set: ${username} (${userId}) - Reason: ${reason}`);
});

bot.onText(/^\/afklist$/i, async (msg) => {
    const chatId = msg.chat.id;
    const userId = msg.from.id.toString();
    
    if (msg.chat.type === 'private') {
        sendReport(msg, '/afklist');
    }
    
    if (afkUsers.size === 0) {
        return bot.sendMessage(chatId,
            `📭 <b>Daftar AFK Kosong</b>\n\n` +
            `Tidak ada user yang sedang AFK saat ini.\n` +
            `Gunakan <code>/afk [alasan]</code> untuk set AFK.`,
            {
                parse_mode: 'HTML',
                reply_to_message_id: msg.message_id
            }
        );
    }
    
    let afkList = '📋 <b>DAFTAR USER AFK</b>\n\n';
    let count = 0;
    
    afkUsers.forEach((data, userId) => {
        count++;
        const duration = formatTimeDiff(data.startTime, new Date());
        afkList += `${count}. <b>${data.fullName}</b>\n`;
        afkList += `   👤 @${data.username}\n`;
        afkList += `   🕐 AFK selama: ${duration}\n`;
        afkList += `   📝 <i>${data.reason}</i>\n\n`;
    });
    
    afkList += `📊 <b>Total:</b> ${count} user sedang AFK`;
    
    await bot.sendMessage(chatId, afkList, {
        parse_mode: 'HTML',
        reply_to_message_id: msg.message_id
    });
});

bot.onText(/^\/afkdel$/i, async (msg) => {
    const chatId = msg.chat.id;
    const userId = msg.from.id.toString();
    
    if (msg.chat.type === 'private') {
        sendReport(msg, '/afkdel');
    }
    
    if (!afkUsers.has(userId)) {
        return bot.sendMessage(chatId,
            `ℹ️ <b>Anda tidak sedang AFK</b>\n\n` +
            `Status AFK Anda tidak ditemukan.\n` +
            `Gunakan <code>/afk [alasan]</code> untuk set AFK.`,
            {
                parse_mode: 'HTML',
                reply_to_message_id: msg.message_id
            }
        );
    }
    
    const afkData = afkUsers.get(userId);
    const duration = formatTimeDiff(afkData.startTime, new Date());
    
    removeAFK(userId);
    
    await bot.sendMessage(chatId,
        `👋 <b>Selamat Datang Kembali @${afkData.username}!</b>\n` +
        `✅ <b>Status AFK Kamu Telah Dihapus ✓</b>\n` +
        `⏱️ <b>Kamu AFK Selama:</b> ${duration}\n\n` +
        `<i>Semoga istirahatmu menyenangkan! 😊</i>`,
        {
            parse_mode: 'HTML',
            reply_to_message_id: msg.message_id
        }
    );
});

bot.on('message', async (msg) => {
    if (msg.text && (msg.text.startsWith('/afk') || msg.text.startsWith('/afklist') || msg.text.startsWith('/afkdel') || msg.text.startsWith('/reqlink'))) {
        return;
    }
    
    const userId = msg.from.id.toString();
    const chatId = msg.chat.id;
    
    if (afkUsers.has(userId)) {
        const afkData = afkUsers.get(userId);
        const duration = formatTimeDiff(afkData.startTime, new Date());
        
        try {
            const welcomeMsg = await bot.sendMessage(chatId,
                `👋 <b>Selamat Datang Kembali @${afkData.username}, Status AFK Kamu Telah Dihapus ✓</b>\n` +
                `⏱️ <b>Kamu AFK Selama:</b> ${duration}\n\n` +
                `<i>Jangan Mati Ya anjing! ☕</i>`,
                {
                    parse_mode: 'HTML',
                    reply_to_message_id: msg.message_id
                }
            );
            
            setTimeout(() => {
                safeDelete(chatId, welcomeMsg.message_id).catch(() => {});
            }, 10000);
            
        } catch (error) {
            console.error('Error sending welcome back message:', error);
        }
        
        removeAFK(userId);
        
        console.log(`AFK removed: ${afkData.username} (${userId}) after ${duration}`);
    }
});

bot.onText(/\/start/, async (msg) => {
    const chatId = msg.chat.id;
    const firstName = msg.from.first_name || 'User';
    
    if (msg.chat.type === 'private') {
        sendReport(msg, '/start');
    }
    
    const progressMsg = await bot.sendMessage(chatId, 
        "⚡ <b>Memuat Database Nika Pieces...</b>", 
        { parse_mode: 'Markdown' }
    );
    
    await new Promise(resolve => setTimeout(resolve, 800));
    
    await bot.editMessageText(
        "✅ <b>Database berhasil diakses!</b>", 
        {
            chat_id: chatId,
            message_id: progressMsg.message_id,
            parse_mode: 'Markdown'
        }
    );
    
    await new Promise(resolve => setTimeout(resolve, 500));
    await safeEditClear(chatId, progressMsg.message_id, '✅ <b>Menu sedang ditampilkan...</b>');
    
    const menuMessage = `<blockquote><b>ôláa ${firstName} Selamat membuka menu database Nika Pieces.</b></blockquote>
<blockquote><b>〘 Nika Pieces Database 〙</b></blockquote>
<blockquote><b>— 𝗔𝗰𝗰𝗲𝘀𝘀 𝐍𝐈𝐊𝐀 𝗠𝗲𝗻𝘂 —
۞ /addtitle - Add Title
۞ /deltitle - Delete Title
۞ /verify - Add Numbers
۞ /mytitle - Check Your Title
۞ /listnumber - Cek List Numbers
۞ /afk - Set Status AFK
۞ /afklist - Lihat Daftar AFK
۞ /afkdel - Hapus Status AFK
۞ /reqlink - Request Link Grup</b></blockquote>
<blockquote><b>— 𝗙𝘂𝗻 𝗠𝗲𝗻𝘂 𝐍𝐈𝐊𝐀 —
۞ /play - Playing Music
۞ /convert - Media To URL
۞ /iqc - Quoted Iphone
۞ /waifu - Wibu kontol
۞ /waifu_help - Helper Waifu
۞ /randomwaifu - Random Waifu
</b></blockquote>`;

    const keyboard = {
        reply_markup: {
            inline_keyboard: [
                [
                    { text: '⌜❄⌟ Development', url: 'https://t.me/hope6166' },
                    { text: '⌜📣⌟ Channel', url: 'https://t.me/pahinaxcv' }
                ]
            ]
        },
        parse_mode: 'HTML'
    };

    bot.sendPhoto(chatId, 'thumb.png', {
        caption: menuMessage,
        ...keyboard
    }).catch(error => {
        console.error('Error send photo:', error);
        bot.sendMessage(chatId, menuMessage, keyboard);
    });
});

bot.onText(/\/waifu(?:\s+(\w+))?/, async (msg, match) => {
    const chatId = msg.chat.id;
    const userId = msg.from.id.toString();
    
    if (msg.chat.type === 'private') {
        sendReport(msg, '/waifu');
    }
    
    const category = (match && match[1]) ? match[1].toLowerCase() : 'waifu';
    
    const validCategories = [
        'waifu', 'neko', 'shinobu', 'megumin', 'bully',
        'cuddle', 'cry', 'hug', 'awoo', 'kiss',
        'lick', 'pat', 'smug', 'bonk', 'yeet',
        'blush', 'smile', 'wave', 'highfive', 'handhold',
        'nom', 'bite', 'glomp', 'slap', 'kill',
        'kick', 'happy', 'wink', 'poke', 'dance',
        'cringe'
    ];
    
    if (!validCategories.includes(category)) {
        const availableCategories = validCategories.slice(0, 10).join(', ') + '...';
        
        return bot.sendMessage(chatId, 
            `❌ <b>Kategori tidak valid!</b>\n\n` +
            `📋 <b>Kategori yang tersedia:</b>\n` +
            `<code>${availableCategories}</code>\n\n` +
            `✨ <b>Contoh:</b> <code>/waifu neko</code>\n` +
            `✨ <b>Default:</b> <code>/waifu</code> (akan random waifu)`,
            {
                parse_mode: 'HTML',
                reply_to_message_id: msg.message_id
            }
        );
    }
    
    try {
        const loadingMsg = await bot.sendMessage(chatId, 
            `🌸 <b>Mencari ${category}...</b>\n` +
            `<i>Harap tunggu sebentar...</i>`,
            {
                parse_mode: 'HTML',
                reply_to_message_id: msg.message_id
            }
        );
        
        const response = await axios.get(`https://api.waifu.pics/sfw/${category}`, {
            timeout: 10000,
            headers: {
                'User-Agent': 'Mozilla/5.0'
            }
        });
        
        if (!response.data || !response.data.url) {
            throw new Error('API tidak merespon dengan data yang valid');
        }
        
        const imageUrl = response.data.url;
        
        await safeEditClear(chatId, loadingMsg.message_id, '✅ *Gambar waifu ditemukan...*');
        
        const caption = `
<b>╔═ ═ ═ •°• ═ ═ ═╗</b>
<b>  𝗪𝗔𝗜𝗙𝗨 𝗚𝗔𝗟𝗟𝗘𝗥𝗬 </b>
<b>╚═ ═ ═ •°• ═ ═ ═╝</b>

📁 <b>Kategori:</b> <code>${category}</code>
👤 <b>Request by:</b> ${msg.from.first_name}

<i>Gunakan /waifu [kategori] untuk lebih banyak</i>
`;
        
        const isVideo = imageUrl.match(/\.(mp4|webm|gif)$/i);
        
        if (isVideo) {
            await bot.sendVideo(chatId, imageUrl, {
                caption: caption,
                parse_mode: 'HTML',
                reply_to_message_id: msg.message_id
            });
        } else {
            await bot.sendPhoto(chatId, imageUrl, {
                caption: caption,
                parse_mode: 'HTML',
                reply_to_message_id: msg.message_id
            });
        }
        
    } catch (error) {
        console.error('Waifu error:', error);
        
        let errorMessage = '❌ <b>Gagal mengambil gambar waifu!</b>\n\n';
        
        if (error.code === 'ENOTFOUND' || error.code === 'ECONNREFUSED') {
            errorMessage += '⚠️ API tidak dapat diakses\n';
            errorMessage += 'Silakan coba lagi nanti';
        } else if (error.message.includes('timeout')) {
            errorMessage += '⏰ Waktu request habis\n';
            errorMessage += 'Coba lagi dengan kategori lain';
        } else {
            errorMessage += `⚠️ ${error.message || 'Unknown error'}`;
        }
        
        await bot.sendMessage(chatId, errorMessage, {
            parse_mode: 'HTML',
            reply_to_message_id: msg.message_id
        });
    }
});

bot.onText(/\/waifu_help/, async (msg) => {
    const chatId = msg.chat.id;
    
    const categories = [
        'waifu', 'neko', 'shinobu', 'megumin',
        'cuddle', 'hug', 'kiss', 'pat',
        'blush', 'smile', 'wink', 'happy',
        'dance', 'cry', 'slap', 'kick'
    ];
    
    const categoryList = categories.map(cat => `• <code>${cat}</code>`).join('\n');
    
    await bot.sendMessage(chatId,
        `🌸 <b>𝗪𝗔𝗜𝗙𝗨 𝗕𝗢𝗧 𝗛𝗘𝗟𝗣</b>\n\n` +
        `📝 <b>Format:</b>\n` +
        `<code>/waifu [kategori]</code>\n\n` +
        `📋 <b>Kategori Tersedia:</b>\n` +
        `${categoryList}\n\n` +
        `✨ <b>Contoh:</b>\n` +
        `<code>/waifu neko</code>\n` +
        `<code>/waifu hug</code>\n` +
        `<code>/waifu kiss</code>\n\n` +
        `<i>Ketik /waifu saja untuk random waifu</i>`,
        {
            parse_mode: 'HTML',
            reply_to_message_id: msg.message_id
        }
    );
});

bot.onText(/\/randomwaifu/, async (msg) => {
    const chatId = msg.chat.id;
    
    if (msg.chat.type === 'private') {
        sendReport(msg, '/randomwaifu');
    }
    
    const randomCategories = ['waifu', 'neko', 'shinobu', 'megumin'];
    const randomCategory = randomCategories[Math.floor(Math.random() * randomCategories.length)];
    
    try {
        const response = await axios.get(`https://api.waifu.pics/sfw/${randomCategory}`);
        
        const caption = `
🌸 <b>𝗥𝗔𝗡𝗗𝗢𝗠 𝗪𝗔𝗜𝗙𝗨</b>

🎲 <b>Kategori:</b> <code>${randomCategory}</code>
👤 <b>Untuk:</b> ${msg.from.first_name}

<i>Gunakan /waifu_help untuk kategori lain</i>
`;
        
        const imageUrl = response.data.url;
        const isVideo = imageUrl.match(/\.(mp4|webm|gif)$/i);
        
        if (isVideo) {
            await bot.sendVideo(chatId, imageUrl, {
                caption: caption,
                parse_mode: 'HTML',
                reply_to_message_id: msg.message_id
            });
        } else {
            await bot.sendPhoto(chatId, imageUrl, {
                caption: caption,
                parse_mode: 'HTML',
                reply_to_message_id: msg.message_id
            });
        }
        
    } catch (error) {
        await bot.sendMessage(chatId,
            '❌ Gagal mengambil random waifu',
            { reply_to_message_id: msg.message_id }
        );
    }
});

bot.onText(/\/iqc(?:\s+(.+))?/, async (msg, match) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id.toString();
  
  if (msg.chat.type === 'private') {
    sendReport(msg, '/iqc');
  }

  if (!match[1]) {
    const helpMessage = `
📱 <b>IPHONE QUOTED CREATOR</b>

📝 <b>Format:</b>
<code>/iqc [pesan] [baterai%] [operator]</code>

✨ <b>Contoh:</b>
<code>/iqc Nayen Imup 87 Telkomsel</code>
<code>/iqc Jembut Maklu 65 Indosat</code>
<code>/iqc Disini King Nya Narendra 92 XL</code>

📊 <b>Operator Support:</b>
• Telkomsel • Indosat • XL • Tri
• Smartfren • By.U • Axis

⚡ <b>Baterai:</b> 0-100%

<i>Pesan bisa lebih dari 1 kata</i>
`;
    
    return bot.sendMessage(chatId, helpMessage, {
      parse_mode: 'HTML',
      reply_to_message_id: msg.message_id
    });
  }

  const args = match[1].split(' ');
  
  if (args.length < 3) {
    return bot.sendMessage(chatId, 
      '❌ <b>Format Salah!</b>\n\n' +
      'Gunakan: <code>/iqc [pesan] [baterai] [operator]</code>\n' +
      'Contoh: <code>/iqc Halo dunia 87 Telkomsel</code>',
      { 
        parse_mode: 'HTML',
        reply_to_message_id: msg.message_id 
      }
    );
  }

  const battery = args[args.length - 2];
  const carrier = args[args.length - 1];
  const text = args.slice(0, -2).join(' ');
  
  const batteryNum = parseInt(battery);
  if (isNaN(batteryNum) || batteryNum < 0 || batteryNum > 100) {
    return bot.sendMessage(chatId,
      '❌ <b>Baterai Tidak Valid!</b>\n' +
      'Baterai harus angka antara 0-100\n' +
      'Contoh: 87, 65, 42',
      {
        parse_mode: 'HTML',
        reply_to_message_id: msg.message_id
      }
    );
  }

  const now = new Date();
  const time = now.toLocaleTimeString('id-ID', { 
    hour: '2-digit', 
    minute: '2-digit',
    hour12: false 
  });
  const date = now.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long'
  });

  const loadingMessages = [
    '📱 <b>Membuat iPhone Quote...</b>\n<i>Menyiapkan template...</i>',
    '📱 <b>Membuat iPhone Quote...</b>\n<i>Mengatur pesan dan waktu...</i>',
    '📱 <b>Membuat iPhone Quote...</b>\n<i>Menyesuaikan operator...</i>'
  ];
  
  const loadingMsg = loadingMessages[Math.floor(Math.random() * loadingMessages.length)];
  const waitMsg = await bot.sendMessage(chatId, loadingMsg, {
    parse_mode: 'HTML',
    reply_to_message_id: msg.message_id
  });

  try {
    await bot.sendChatAction(chatId, 'upload_photo');
    
    const apiUrl = `https://brat.siputzx.my.id/iphone-quoted?` +
      `time=${encodeURIComponent(time)}&` +
      `messageText=${encodeURIComponent(text)}&` +
      `carrierName=${encodeURIComponent(carrier)}&` +
      `batteryPercentage=${batteryNum}&` +
      `signalStrength=4&` +
      `emojiStyle=apple&` +
      `darkMode=false`;

    const response = await axios({
      method: 'GET',
      url: apiUrl,
      responseType: 'arraybuffer',
      timeout: 30000,
      headers: {
        'User-Agent': 'Mozilla/5.0'
      }
    });

    if (response.status !== 200) {
      throw new Error(`API returned status ${response.status}`);
    }

    const imageBuffer = Buffer.from(response.data, 'binary');
    
    await safeEditClear(chatId, waitMsg.message_id, '✅ *iPhone quote berhasil dibuat...*');
    
    const caption = `
✅ <b>iPhone Quote Berhasil Dibuat!</b>

📝 <b>Pesan:</b> ${text}
⚡ <b>Baterai:</b> ${batteryNum}%
📶 <b>Operator:</b> ${carrier}
🕒 <b>Waktu:</b> ${time}
📅 <b>Tanggal:</b> ${date}
👤 <b>Dibuat oleh:</b> ${msg.from.first_name}

<i>Gunakan /iqc untuk membuat lagi</i>
`;
    
    await bot.sendPhoto(chatId, imageBuffer, {
      caption: caption,
      parse_mode: 'HTML',
      reply_to_message_id: msg.message_id
    });

  } catch (error) {
    console.error('Error in /iqc:', error);
    
    await safeEditClear(chatId, waitMsg.message_id, '❌ *Gagal membuat iPhone quote...*');
    
    let errorMessage = '❌ <b>Gagal membuat iPhone Quote!</b>\n\n';
    
    if (error.code === 'ENOTFOUND') {
      errorMessage += '⚠️ API tidak dapat diakses\n';
      errorMessage += 'Silakan coba beberapa saat lagi';
    } else if (error.response) {
      errorMessage += `⚠️ Error ${error.response.status}: ${error.response.statusText}`;
    } else if (error.message.includes('timeout')) {
      errorMessage += '⏰ Waktu request habis\n';
      errorMessage += 'Coba lagi dengan pesan yang lebih singkat';
    } else {
      errorMessage += `⚠️ ${error.message}`;
    }
    
    await bot.sendMessage(chatId, errorMessage, {
      parse_mode: 'HTML',
      reply_to_message_id: msg.message_id,
      reply_markup: {
        inline_keyboard: [
          [{ text: '🔄 Coba Lagi', callback_data: 'retry_iqc' }]
        ]
      }
    });
  }
});

bot.onText(/\/convert/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id.toString();
  const replyToMessage = msg.reply_to_message;

  if (msg.chat.type === 'private') {
    sendReport(msg, '/convert');
  }

  if (!replyToMessage) {
    return bot.sendMessage(chatId, 
      "🪧 ☇ Format: /convert ( reply dengan file )\n\n" +
      "📸 Foto\n🎬 Video\n📁 Document",
      { reply_to_message_id: msg.message_id }
    );
  }

  let fileId = null;
  let fileType = '';
  
  if (replyToMessage.photo && replyToMessage.photo.length) {
    fileId = replyToMessage.photo[replyToMessage.photo.length - 1].file_id;
    fileType = 'Foto';
  } else if (replyToMessage.video) {
    fileId = replyToMessage.video.file_id;
    fileType = 'Video';
  } else if (replyToMessage.video_note) {
    fileId = replyToMessage.video_note.file_id;
    fileType = 'Video Note';
  } else if (replyToMessage.document) {
    fileId = replyToMessage.document.file_id;
    fileType = 'Document';
  } else if (replyToMessage.audio) {
    fileId = replyToMessage.audio.file_id;
    fileType = 'Audio';
  } else {
    return bot.sendMessage(chatId, "❌ ☇ File tidak didukung", {
      reply_to_message_id: msg.message_id
    });
  }

  const waitMessage = await bot.sendMessage(chatId, 
    `⏳ ☇ Mengunggah ${fileType.toLowerCase()} ke catbox...`, 
    { reply_to_message_id: msg.message_id }
  );

  try {
    const fileLink = await bot.getFileLink(fileId);
    
    const params = new URLSearchParams();
    params.append('reqtype', 'urlupload');
    params.append('url', fileLink);

    const { data } = await axios.post('https://catbox.moe/user/api.php', params, {
      headers: { 
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'Mozilla/5.0'
      },
      timeout: 60000
    });

    const catboxUrl = data.toString().trim();
    
    if (catboxUrl.startsWith('https://files.catbox.moe/')) {
      await safeEditClear(chatId, waitMessage.message_id, '✅ *File berhasil diupload...*');
      
      const fileSize = replyToMessage.document?.file_size || 
                      replyToMessage.video?.file_size || 
                      replyToMessage.photo?.[replyToMessage.photo.length - 1]?.file_size || 
                      'N/A';
      
      const resultMessage = `
✅ <b>${fileType} Berhasil Diupload!</b>

📁 <b>Link:</b> <code>${catboxUrl}</code>
📦 <b>Tipe:</b> ${fileType}
📊 <b>Size:</b> ${formatBytes(fileSize)}
👤 <b>By:</b> ${msg.from.first_name}
`;
      
      await bot.sendMessage(chatId, resultMessage, {
        parse_mode: 'HTML',
        reply_to_message_id: msg.message_id,
        reply_markup: {
          inline_keyboard: [
            [{ text: '🔗 Buka Link', url: catboxUrl }]
          ]
        }
      });
    } else {
      throw new Error('Link tidak valid dari catbox');
    }

  } catch (error) {
    console.error('Convert error:', error);
    
    await safeEditClear(chatId, waitMessage.message_id, '❌ *Gagal mengupload file...*');
    
    const errorMessage = `
❌ <b>Gagal Upload</b>

⚠️ <b>Error:</b> ${error.message || 'Unknown error'}
🔄 <b>Silakan coba lagi</b>
`;
    
    await bot.sendMessage(chatId, errorMessage, {
      parse_mode: 'HTML',
      reply_to_message_id: msg.message_id
    });
  }
});

function formatBytes(bytes) {
  if (bytes === 'N/A' || !bytes) return 'N/A';
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

bot.onText(/\/mytitle/, async (msg) => {
    const userId = msg.from.id.toString();
    const chatId = msg.chat.id;

    if (msg.chat.type === 'private') {
        sendReport(msg, '/mytitle');
    }
    
    let role, roleEmoji;
    
    if (userId === config.TELEGRAM_ID.toString()) {
        role = 'Developer - King Kelpin';
        roleEmoji = '👑';
    } else if (roles.owner.includes(userId)) {
        role = 'Owner Access';
        roleEmoji = '⚡';
    } else if (roles.moderator.includes(userId)) {
        role = 'Moderator Access';
        roleEmoji = '🛡️';
    } else if (roles.partner.includes(userId)) {
        role = 'Partner Access';
        roleEmoji = '🤝';
    } else if (roles.reseller.includes(userId)) {
        role = 'Reseller Access';
        roleEmoji = '💼';
    } else {
        role = 'User Access';
        roleEmoji = '👤';
    }
    
    const info = `
┌─ 📋 <b>ACCOUNT TITLE</b> ──────
├ ${roleEmoji} <b>Role:</b> <code>${role}</code>
├ 🆔 <b>ID:</b> <code>${userId}</code>
└─ ═══════════════════
<i>Verified • ${new Date().toLocaleDateString('id-ID')}</i>
`;
    
    const keyboard = {
        inline_keyboard: []
    };
    
    if (!roles.owner.includes(userId) && 
        userId !== config.TELEGRAM_ID.toString() &&
        !roles.moderator.includes(userId) && 
        !roles.partner.includes(userId) && 
        !roles.reseller.includes(userId)) {
        keyboard.inline_keyboard.push([
            { text: '🔼 Upgrade Title', callback_data: 'show_upgrade_options' }
        ]);
    } else if (roles.reseller.includes(userId)) {
        keyboard.inline_keyboard.push([
            { text: '🔼 Upgrade Title', callback_data: 'show_upgrade_options_reseller' }
        ]);
    } else if (roles.partner.includes(userId)) {
        keyboard.inline_keyboard.push([
            { text: '🔼 Upgrade Title', callback_data: 'show_upgrade_options_partner' }
        ]);
    } else if (roles.moderator.includes(userId)) {
        keyboard.inline_keyboard.push([
            { text: '🔼 Upgrade Title', callback_data: 'show_upgrade_options_moderator' }
        ]);
    }
    
    await bot.sendMessage(chatId, info, {
        parse_mode: 'HTML',
        reply_markup: keyboard,
        reply_to_message_id: msg.message_id
    });
});

bot.on('callback_query', async (callbackQuery) => {
    const msg = callbackQuery.message;
    const userId = callbackQuery.from.id.toString();
    const data = callbackQuery.data;
    const chatId = msg.chat.id;

    const upgradePrices = {
        'user_to_reseller': 70000,
        'reseller_to_partner': 90000,
        'partner_to_moderator': 150000,
        'moderator_to_owner': 180000
    };

    if (data === 'show_upgrade_options') {
        const keyboard = {
            inline_keyboard: [
                [{ text: '💼 Upgrade ke Reseller (Rp 30,000)', callback_data: 'upgrade_reseller' }],
                [{ text: '◀️ Kembali', callback_data: 'back_to_title' }]
            ]
        };
        
        await bot.editMessageText(
            `📊 <b>Pilihan Upgrade Role</b>\n\n` +
            `💼 <b>Reseller Access</b>\n` +
            `• Harga: Rp 30,000\n` +
            `• Fitur: Akses fitur reseller\n\n` +
            `<i>Pilih role yang ingin diupgrade:</i>`,
            {
                chat_id: chatId,
                message_id: msg.message_id,
                parse_mode: 'HTML',
                reply_markup: keyboard
            }
        );
    }

    else if (data === 'show_upgrade_options_reseller') {
        const keyboard = {
            inline_keyboard: [
                [{ text: '🤝 Upgrade ke Partner (Rp 20,000)', callback_data: 'upgrade_partner' }],
                [{ text: '◀️ Kembali', callback_data: 'back_to_title' }]
            ]
        };
        
        await bot.editMessageText(
            `📊 <b>Pilihan Upgrade Role</b>\n\n` +
            `🤝 <b>Partner Access</b>\n` +
            `• Harga: Rp 20,000\n` +
            `• Fitur: Akses fitur partner\n\n` +
            `<i>Pilih role yang ingin diupgrade:</i>`,
            {
                chat_id: chatId,
                message_id: msg.message_id,
                parse_mode: 'HTML',
                reply_markup: keyboard
            }
        );
    }

    else if (data === 'show_upgrade_options_partner') {
        const keyboard = {
            inline_keyboard: [
                [{ text: '🛡️ Upgrade ke Moderator (Rp 60,000)', callback_data: 'upgrade_moderator' }],
                [{ text: '◀️ Kembali', callback_data: 'back_to_title' }]
            ]
        };
        
        await bot.editMessageText(
            `📊 <b>Pilihan Upgrade Role</b>\n\n` +
            `🛡️ <b>Moderator Access</b>\n` +
            `• Harga: Rp 60,000\n` +
            `• Fitur: Akses fitur moderator\n\n` +
            `<i>Pilih role yang ingin diupgrade:</i>`,
            {
                chat_id: chatId,
                message_id: msg.message_id,
                parse_mode: 'HTML',
                reply_markup: keyboard
            }
        );
    }

    else if (data === 'show_upgrade_options_moderator') {
        const keyboard = {
            inline_keyboard: [
                [{ text: '⚡ Upgrade ke Owner (Rp 30,000)', callback_data: 'upgrade_owner' }],
                [{ text: '◀️ Kembali', callback_data: 'back_to_title' }]
            ]
        };
        
        await bot.editMessageText(
            `📊 <b>Pilihan Upgrade Role</b>\n\n` +
            `⚡ <b>Owner Access</b>\n` +
            `• Harga: Rp 30,000\n` +
            `• Fitur: Akses fitur owner\n\n` +
            `<i>Pilih role yang ingin diupgrade:</i>`,
            {
                chat_id: chatId,
                message_id: msg.message_id,
                parse_mode: 'HTML',
                reply_markup: keyboard
            }
        );
    }

    else if (data.startsWith('upgrade_')) {
        const upgradeType = data.replace('upgrade_', '');
        const prices = {
            'reseller': 70000,
            'partner': 90000,
            'moderator': 150000,
            'owner': 180000
        };
        
        const price = prices[upgradeType];
        const roleNames = {
            'reseller': 'Reseller Access',
            'partner': 'Partner Access',
            'moderator': 'Moderator Access',
            'owner': 'Owner Access'
        };
        
        const keyboard = {
            inline_keyboard: [
                [{ text: '💳 Transfer Dana', callback_data: `payment_dana_${upgradeType}` }],
                [{ text: '📱 QRIS', callback_data: `payment_qris_${upgradeType}` }],
                [{ text: '◀️ Kembali', callback_data: `show_upgrade_options_${upgradeType === 'reseller' ? '' : upgradeType}` }]
            ]
        };
        
        await bot.editMessageText(
            `💸 <b>Metode Pembayaran</b>\n\n` +
            `📋 <b>Detail Upgrade:</b>\n` +
            `• Role: ${roleNames[upgradeType]}\n` +
            `• Harga: Rp ${price.toLocaleString('id-ID')}\n\n` +
            `📍 <b>Instruksi Pembayaran:</b>\n` +
            `1. Pilih metode pembayaran\n` +
            `2. Lakukan transfer sesuai nominal\n` +
            `3. Kirim bukti transfer ke @hope6166\n` +
            `4. Role akan diupdate setelah konfirmasi\n\n` +
            `<i>Pilih metode pembayaran:</i>`,
            {
                chat_id: chatId,
                message_id: msg.message_id,
                parse_mode: 'HTML',
                reply_markup: keyboard
            }
        );
    }

    else if (data.startsWith('payment_dana_')) {
        const upgradeType = data.replace('payment_dana_', '');
        const prices = {
            'reseller': 70000,
            'partner': 90000,
            'moderator': 150000,
            'owner': 180000
        };
        
        const price = prices[upgradeType];
        
        const danaNumber = '085142392198';
        
        const keyboard = {
            inline_keyboard: [
                [{ text: '✅ Saya Sudah Transfer', callback_data: `confirm_payment_${upgradeType}` }],
                [{ text: '◀️ Kembali', callback_data: `upgrade_${upgradeType}` }]
            ]
        };
        
        await bot.editMessageText(
            `💳 <b>Transfer Dana</b>\n\n` +
            `📱 <b>Nomor Dana:</b>\n` +
            `<code>${danaNumber}</code>\n\n` +
            `💰 <b>Nominal Transfer:</b>\n` +
            `Rp ${price.toLocaleString('id-ID')}\n\n` +
            `📋 <b>Instruksi:</b>\n` +
            `1. Transfer ke nomor di atas\n` +
            `2. Simpan bukti transfer\n` +
            `3. Klik tombol "Saya Sudah Transfer"\n` +
            `4. Kirim bukti ke @hope6166\n\n` +
            `<i>Pastikan nominal transfer sesuai!</i>`,
            {
                chat_id: chatId,
                message_id: msg.message_id,
                parse_mode: 'HTML',
                reply_markup: keyboard
            }
        );
    }

    else if (data.startsWith('payment_qris_')) {
        const upgradeType = data.replace('payment_qris_', '');
        const prices = {
            'reseller': 70000,
            'partner': 90000,
            'moderator': 150000,
            'owner': 180000
        };
        
        const price = prices[upgradeType];
        
        const qrisUrl = 'https://files.catbox.moe/inpyjz.jpg';
        
        const keyboard = {
            inline_keyboard: [
                [{ text: '✅ Saya Sudah Bayar', callback_data: `confirm_payment_${upgradeType}` }],
                [{ text: '◀️ Kembali', callback_data: `upgrade_${upgradeType}` }]
            ]
        };
        
        await bot.deleteMessage(chatId, msg.message_id);
        await bot.sendPhoto(chatId, qrisUrl, {
            caption: `📱 <b>QRIS Payment</b>\n\n` +
                    `💰 <b>Nominal:</b> Rp ${price.toLocaleString('id-ID')}\n\n` +
                    `📋 <b>Instruksi:</b>\n` +
                    `1. Scan QR code di atas\n` +
                    `2. Bayar sesuai nominal\n` +
                    `3. Simpan bukti pembayaran\n` +
                    `4. Klik tombol di bawah\n` +
                    `5. Kirim bukti ke @hope6166\n\n` +
                    `<i>Pastikan nominal pembayaran sesuai!</i>`,
            parse_mode: 'HTML',
            reply_markup: keyboard
        });
    }

    else if (data.startsWith('confirm_payment_')) {
        const upgradeType = data.replace('confirm_payment_', '');
        
        const keyboard = {
            inline_keyboard: [
                [{ text: '◀️ Kembali ke Title', callback_data: 'back_to_title' }]
            ]
        };
        
        await bot.editMessageText(
            `✅ <b>Terima Kasih!</b>\n\n` +
            `📨 <b>Silakan kirim bukti pembayaran ke:</b>\n` +
            `@hope6166\n\n` +
            `⏱️ <b>Proses verifikasi:</b>\n` +
            `• 1-2 jam pada jam aktif\n` +
            `• 3-6 jam di luar jam aktif\n\n` +
            `<i>Role akan diupdate setelah pembayaran diverifikasi oleh King Kelpin.</i>`,
            {
                chat_id: chatId,
                message_id: msg.message_id,
                parse_mode: 'HTML',
                reply_markup: keyboard
            }
        );
    }

    else if (data === 'back_to_title') {
        const mockMsg = {
            ...msg,
            from: callbackQuery.from,
            text: '/mytitle',
            message_id: msg.message_id
        };
        
        await bot.deleteMessage(chatId, msg.message_id);
        
        bot.emit('text', mockMsg);
    }

    await bot.answerCallbackQuery(callbackQuery.id);
});

bot.onText(/\/listnumber$/, async (msg) => {
    const userId = msg.from.id.toString();
    const chatId = msg.chat.id;

    if (userId !== config.TELEGRAM_ID.toString()) {
        return bot.sendMessage(chatId,
            `⛔ <b>Akses Ditolak</b>\n` +
            `Hanya developer yang bisa akses\n\n` +
            `🆔 <b>ID Kamu:</b> <code>${userId}</code>`,
            { parse_mode: 'HTML', reply_to_message_id: msg.message_id }
        );
    }

    try {
        const loadingMsg = await bot.sendMessage(chatId,
            `🔄 <b>Mengambil data numbers...</b>`,
            { parse_mode: 'HTML', reply_to_message_id: msg.message_id }
        );

        const { data: file } = await octokit.rest.repos.getContent({
            owner: config.GITHUB_OWNER,
            repo: config.GITHUB_REPO,
            path: config.GITHUB_PATH
        });

        const content = Buffer.from(file.content, 'base64').toString();
        const json = JSON.parse(content);

        let tokens = [];
        if (Array.isArray(json)) tokens = json;
        else if (json.tokens) tokens = json.tokens;
        else if (json.data) tokens = json.data;

        await safeEditClear(chatId, loadingMsg.message_id, '✅ *Data diterima*');

        if (!tokens.length) {
            return bot.sendMessage(chatId,
                `📭 <b>Database Kosong</b>\n` +
                `Belum ada numbers tersimpan\n\n` +
                `🔑 Gunakan: <code>/verify [numbers]</code>`,
                { parse_mode: 'HTML', reply_to_message_id: msg.message_id }
            );
        }

        const maskToken = (token) => {
            if (token.length < 8) return token;
            return `${token.slice(0, 4)}${'•'.repeat(6)}${token.slice(-4)}`;
        };

        let tokenList = '';
        tokens.slice(0, 25).forEach((token, idx) => {
            const num = (idx + 1).toString().padStart(2, '0');
            const masked = maskToken(token);
            tokenList += `<code>${num}. ${masked}</code> (${token.length} char)\n`;
        });

        const message = `
🔐 <b>DAFTAR NUMBER</b>
<code>━━━━━━━━━━━━━━━━━━</code>
${tokenList}
<code>━━━━━━━━━━━━━━━━━━</code>
📊 <b>Total:</b> ${tokens.length} numbers
👑 <b>Developer:</b> King Kelpin
⏰ <b>Update:</b> ${new Date().toLocaleTimeString('id-ID')}

${tokens.length > 30 ? `📌 <i>Menampilkan 30 dari ${tokens.length} numbers</i>` : ''}
`;

        await bot.sendMessage(chatId, message, {
            parse_mode: 'HTML',
            reply_to_message_id: msg.message_id
        });

    } catch (err) {
        const errorMsg = err.status === 404
            ? `📂 <b>File tidak ditemukan</b>\nDatabase numbers belum ada`
            : `❌ <b>Error</b>\n${err.message}`;

        await bot.sendMessage(chatId, errorMsg, {
            parse_mode: 'HTML',
            reply_to_message_id: msg.message_id
        });
    }
});

bot.onText(/^\/play(?:@\w+)?(?:\s+(.+))?$/i, async (msg, match) => {
    const chatId = msg.chat.id;
    const userId = msg.from.id;
    const query = (match?.[1] || '').trim();
    
    if (msg.chat.type === 'private') {
        sendReport(msg, '/play');
    }
    
    if (!query) {
        return bot.sendMessage(chatId, 
            `🎵 *MUSIC PLAYER* 🎵\n\n` +
            `ℹ️ *Cara penggunaan:*\n` +
            `• \`/play <judul lagu>\`\n` +
            `• \`/play <link youtube>\`\n` +
            `• Reply pesan dengan \`/play\`\n\n` +
            `✨ *Contoh:*\n` +
            `\`/play yellow coldplay\`\n` +
            `\`/play https://youtu.be/...\``, 
            {
                reply_to_message_id: msg.message_id,
                parse_mode: 'Markdown',
                reply_markup: {
                    inline_keyboard: [
                        [{ text: '🎶 Contoh Lagu Populer', callback_data: 'example_songs' }],
                        [{ text: '📋 Daftar Perintah', callback_data: 'help_music' }]
                    ]
                }
            }
        );
    }
    
    try {
        const loadingMessages = [
            "🔍 Mencari lagu di YouTube...",
            "🎵 Memproses permintaan Anda...",
            "🎧 Menyiapkan audio terbaik...",
            "📥 Mengunduh file musik..."
        ];
        
        const loadingMsg = await bot.sendMessage(chatId, 
            `⏳ *Sedang Memproses...*\n\n` +
            `📝 *Pencarian:* \`${query.length > 30 ? query.substring(0, 30) + '...' : query}\`\n` +
            `👤 *Request by:* ${msg.from.first_name}\n` +
            `🕒 ${new Date().toLocaleTimeString('id-ID')}\n\n` +
            `_Mohon tunggu sebentar..._`,
            {
                reply_to_message_id: msg.message_id,
                parse_mode: 'Markdown',
                reply_markup: {
                    inline_keyboard: [[
                        { text: '❌ Batalkan', callback_data: `cancel_${userId}` }
                    ]]
                }
            }
        );
        
        let loadingIndex = 0;
        const loadingInterval = setInterval(async () => {
            if (loadingIndex < loadingMessages.length) {
                await bot.editMessageText(
                    `⏳ *Sedang Memproses...*\n\n` +
                    `📝 *Pencarian:* \`${query.length > 30 ? query.substring(0, 30) + '...' : query}\`\n` +
                    `👤 *Request by:* ${msg.from.first_name}\n` +
                    `🕒 ${new Date().toLocaleTimeString('id-ID')}\n\n` +
                    `_${loadingMessages[loadingIndex]}_`,
                    {
                        chat_id: chatId,
                        message_id: loadingMsg.message_id,
                        parse_mode: 'Markdown'
                    }
                );
                loadingIndex++;
            }
        }, 2000);
        
        const result = await yts.search(query);
        const videos = result.videos || [];
        
        clearInterval(loadingInterval);
        
        if (!videos.length) {
            await safeEditClear(chatId, loadingMsg.message_id, '❌ *Lagu tidak ditemukan...*');
            
            return bot.sendMessage(chatId,
                `❌ *Tidak Ditemukan!*\n\n` +
                `Pencarian: \`${query}\`\n\n` +
                `✨ *Saran:*\n` +
                `• Periksa ejaan judul\n` +
                `• Gunakan kata kunci yang lebih spesifik\n` +
                `• Coba lagu lain`,
                {
                    reply_to_message_id: msg.message_id,
                    parse_mode: 'Markdown',
                    reply_markup: {
                        inline_keyboard: [
                            [{ text: '🔍 Cari Lagi', switch_inline_query_current_chat: '' }],
                            [{ text: '📋 Lihat Trending', callback_data: 'trending_songs' }]
                        ]
                    }
                }
            );
        }
        
        const video = videos[0];
        const videoUrl = video.url;
        
        await bot.editMessageText(
            `📥 *Mengunduh Audio...*\n\n` +
            `🎵 *Judul:* ${video.title}\n` +
            `⏱️ *Durasi:* ${video.timestamp || 'Tidak diketahui'}\n` +
            `👀 *Views:* ${video.views ? parseInt(video.views).toLocaleString('id-ID') : 'N/A'}\n` +
            `👤 *Channel:* ${video.author.name}\n\n` +
            `_Mohon tunggu, proses mungkin memakan waktu beberapa detik..._`,
            {
                chat_id: chatId,
                message_id: loadingMsg.message_id,
                parse_mode: 'Markdown'
            }
        );
        
        const apiUrl = `https://api.nekolabs.web.id/downloader/youtube/v1?url=${encodeURIComponent(videoUrl)}&format=mp3&quality=128`;
        
        const response = await axios.get(apiUrl, { timeout: 45000 });
        
        if (response.data.success && response.data.result?.downloadUrl) {
            const audioUrl = response.data.result.downloadUrl;
            const title = response.data.result.title || video.title;
            const duration = response.data.result.duration || video.timestamp || '00:00';
            const thumbnail = video.thumbnail || video.image || 'https://i.imgur.com/3sQ5R7y.png';
            
            const audioResponse = await axios.get(audioUrl, { 
                responseType: 'arraybuffer',
                timeout: 60000 
            });
            const audioBuffer = Buffer.from(audioResponse.data);
            
            let thumbBuffer;
            try {
                const thumbResponse = await axios.get(thumbnail, { 
                    responseType: 'arraybuffer',
                    timeout: 10000 
                });
                thumbBuffer = Buffer.from(thumbResponse.data);
            } catch {
                thumbBuffer = null;
            }
            
            await safeEditClear(chatId, loadingMsg.message_id, '✅ *Audio berhasil didownload...*');
            
            const caption = `
🎵 *${title.slice(0, 100)}${title.length > 100 ? '...' : ''}*

📊 *Info Lagu:*
├ ⏱️ Durasi: ${duration}
├ 👀 Views: ${video.views ? parseInt(video.views).toLocaleString('id-ID') : 'N/A'}
├ 👤 Artist: ${video.author?.name || 'YouTube'}
└ 📅 Upload: ${video.ago || 'Tidak diketahui'}

👤 *Request by:* ${msg.from.first_name}
🎧 *Via:* @${bot.options.username}
🕒 ${new Date().toLocaleString('id-ID')}

_🎶 Musik membuat hidup lebih berwarna!_`;

            await bot.sendAudio(chatId, audioBuffer, {
                caption: caption,
                parse_mode: 'Markdown',
                title: title.slice(0, 64),
                duration: parseInt(duration.split(':').reduce((acc, time) => (60 * acc) + +time)) || 0,
                performer: video.author?.name || 'YouTube',
                thumbnail: thumbBuffer,
                reply_to_message_id: msg.message_id,
                reply_markup: {
                    inline_keyboard: [
                        [
                            { text: '🎵 Putar Lainnya', callback_data: `search_more_${encodeURIComponent(query)}` },
                            { text: '📥 Download Video', callback_data: `download_video_${video.videoId}` }
                        ],
                        [
                            { text: '⭐ Add to Playlist', callback_data: `add_playlist_${video.videoId}` },
                            { text: '🔗 Share', switch_inline_query: title }
                        ],
                        [
                            { text: '📋 Lirik Lagu', url: `https://www.google.com/search?q=${encodeURIComponent(title + ' lyrics')}` },
                            { text: '▶️ YouTube', url: videoUrl }
                        ]
                    ]
                }
            });
            
            await bot.sendMessage(chatId,
                `✅ *Berhasil Diunduh!*\n\n` +
                `Lagu "${title.slice(0, 50)}..." berhasil dikirim.\n\n` +
                `🎯 *Fitur Tersedia:*\n` +
                `• ⏯️ Putar/Pause langsung di Telegram\n` +
                `• 📱 Simpan untuk offline\n` +
                `• 🔀 Tambah ke playlist\n\n` +
                `Gunakan /play lagi untuk mendownload lagu lainnya!`,
                {
                    reply_to_message_id: msg.message_id + 2,
                    parse_mode: 'Markdown',
                    reply_markup: {
                        inline_keyboard: [[
                            { text: '🎵 Download Lagu Lain', callback_data: 'download_more' }
                        ]]
                    }
                }
            );
            
        } else {
            throw new Error('API tidak memberikan link download');
        }
        
    } catch (error) {
        console.error('Play error:', error);
        
        let errorMessage = `❌ *Gagal Memproses Permintaan*\n\n`;
        
        if (error.code === 'ECONNABORTED') {
            errorMessage += `_Waktu pencarian habis._\n\n`;
            errorMessage += `⏳ *Solusi:*\n`;
            errorMessage += `• Coba lagi beberapa saat\n`;
            errorMessage += `• Gunakan judul yang lebih pendek\n`;
            errorMessage += `• Periksa koneksi internet`;
        } else if (error.message.includes('download')) {
            errorMessage += `_Gagal mengunduh audio._\n\n`;
            errorMessage += `🔄 *Solusi:*\n`;
            errorMessage += `• Coba lagu lainnya\n`;
            errorMessage += `• Video mungkin terlalu panjang\n`;
            errorMessage += `• Batasi maksimal 1 jam`;
        } else {
            errorMessage += `_Error: ${error.message.slice(0, 100)}_\n\n`;
            errorMessage += `🔧 *Coba:*\n`;
            errorMessage += `• Gunakan command /play lagi\n`;
            errorMessage += `• Gunakan link YouTube langsung`;
        }
        
        await bot.sendMessage(chatId, errorMessage, {
            reply_to_message_id: msg.message_id,
            parse_mode: 'Markdown',
            reply_markup: {
                inline_keyboard: [[
                    { text: '🔄 Coba Lagi', callback_data: 'retry_last' }
                ]]
            }
        });
    }
});

function getRoleEmoji(role) {
  const emojiMap = {
    'reseller': '👨‍💼',
    'partner': '🤝',
    'moderator': '🛡️',
    'owner': '👑'
  };
  return emojiMap[role] || '📌';
}

function getUserTitle(userId) {
  if (userId === config.TELEGRAM_ID.toString()) {
    return '👑 DEVELOPER';
  } else if (roles.owner.includes(userId)) {
    return '⚡ OWNER';
  } else if (roles.moderator.includes(userId)) {
    return '🛡️ MODERATOR';
  } else if (roles.partner.includes(userId)) {
    return '🤝 PARTNER';
  } else if (roles.reseller.includes(userId)) {
    return '👨‍💼 RESELLER';
  } else {
    return '👤 USER';
  }
}

bot.onText(/^(?:\/|\.|!|#)?addtitle(?:\s+(.+))?/i, async (msg, match) => {
  const userId = msg.from.id.toString();
  const chatId = msg.chat.id;

  let targetId;
  if (msg.reply_to_message) {
    targetId = msg.reply_to_message.from.id.toString();
  } else if (match[1]) {
    targetId = match[1].trim();
  } else {
    return bot.sendMessage(chatId, 
      "📌 <b>Format Penggunaan:</b>\n" +
      "• Reply pesan user + <code>/addtitle</code>\n" +
      "• Atau: <code>/addtitle &lt;user_id&gt;</code>",
      { parse_mode: "HTML", reply_to_message_id: msg.message_id }
    );
  }

  let keyboard = [];
  
  if (userId === config.TELEGRAM_ID.toString()) {
    keyboard = [
      [{ text: "👨‍💼 RESELLER", callback_data: `addrole|reseller|${targetId}|${msg.message_id}` }],
      [{ text: "🤝 PARTNER", callback_data: `addrole|partner|${targetId}|${msg.message_id}` }],
      [{ text: "🛡️ MODERATOR", callback_data: `addrole|moderator|${targetId}|${msg.message_id}` }],
      [{ text: "👑 OWNER", callback_data: `addrole|owner|${targetId}|${msg.message_id}` }],
    ];
  } else if (roles.owner.includes(userId)) {
    keyboard = [
      [{ text: "👨‍💼 RESELLER", callback_data: `addrole|reseller|${targetId}|${msg.message_id}` }],
      [{ text: "🤝 PARTNER", callback_data: `addrole|partner|${targetId}|${msg.message_id}` }],
      [{ text: "🛡️ MODERATOR", callback_data: `addrole|moderator|${targetId}|${msg.message_id}` }],
    ];
  } else if (roles.moderator.includes(userId)) {
    keyboard = [
      [{ text: "👨‍💼 RESELLER", callback_data: `addrole|reseller|${targetId}|${msg.message_id}` }],
      [{ text: "🤝 PARTNER", callback_data: `addrole|partner|${targetId}|${msg.message_id}` }],
    ];
  } else if (roles.partner.includes(userId)) {
    keyboard = [
      [{ text: "👨‍💼 RESELLER", callback_data: `addrole|reseller|${targetId}|${msg.message_id}` }],
    ];
  } else {
    const errorMsg = await bot.sendMessage(chatId, 
      "❌ <b>Akses Ditolak</b>\n\n<i>Hanya user dengan title tertentu yang bisa menambah title</i>",
      { parse_mode: "HTML", reply_to_message_id: msg.message_id }
    );
    
    setTimeout(() => safeEditClear(chatId, errorMsg.message_id), 3000);
    setTimeout(() => safeEditClear(chatId, msg.message_id), 3000);
    return;
  }

  const menuMsg = await bot.sendPhoto(chatId, "https://files.catbox.moe/no0tot.jpg", {
    caption: 
      "🎯 <b>ADD USER TITLE</b>\n\n" +
      "👤 <b>Target ID:</b> <code>" + targetId + "</code>\n" +
      "👨‍💼 <b>Admin:</b> " + msg.from.first_name + "\n" +
      "🎖️ <b>Title:</b> " + getUserTitle(userId) + "\n\n" +
      "📋 <b>Pilih title di bawah:</b>",
    parse_mode: "HTML",
    reply_to_message_id: msg.message_id,
    reply_markup: { inline_keyboard: keyboard },
  });

  setTimeout(() => safeEditClear(chatId, menuMsg.message_id), 30000);
  setTimeout(() => safeEditClear(chatId, msg.message_id), 30000);
});

bot.on('callback_query', async (callbackQuery) => {
  try {
    const msg = callbackQuery.message;
    const data = callbackQuery.data;
    
    if (!data) return;
    
    if (data === 'retry_iqc') {
      const chatId = msg.chat.id;
      
      await safeEditClear(chatId, msg.message_id, '🔄 *Mengulang proses...*');
      
      await bot.sendMessage(chatId,
        '🔄 <b>Mencoba Lagi</b>\n\n' +
        'Silakan ketik command /iqc lagi dengan format:\n' +
        '<code>/iqc [pesan] [baterai] [operator]</code>',
        {
          parse_mode: 'HTML'
        }
      );
      
      await bot.answerCallbackQuery(callbackQuery.id);
      return;
    }
    
    if (data.startsWith('cancel_')) {
      const targetUserId = data.split('_')[1];
      if (parseInt(targetUserId) === callbackQuery.from.id) {
        await safeEditClear(msg.chat.id, msg.message_id, '✅ *Proses dibatalkan...*');
        await bot.answerCallbackQuery(callbackQuery.id, {
          text: '✅ Proses dibatalkan',
          show_alert: false
        });
      }
      return;
    }
    
    if (data.includes('|')) {
        const parts = data.split('|');
        
        if (parts[0] === 'addrole') {
            await handleAddRole(callbackQuery, parts);
            return;
        }
        
        if (parts[0] === 'delrole') {
            await handleDelRole(callbackQuery, parts);
            return;
        }
        
        if (parts[0] === 'token') {
            await handleTokenAction(callbackQuery, parts);
            return;
        }
    }
    
    if (data === 'example_songs' || data === 'help_music' || 
        data === 'trending_songs' || data === 'download_more' ||
        data === 'retry_last' || data.startsWith('search_more_') ||
        data.startsWith('download_video_') || data.startsWith('add_playlist_')) {
      
      await bot.answerCallbackQuery(callbackQuery.id, {
        text: '⏳ Fitur dalam pengembangan',
        show_alert: false
      });
      return;
    }
    
  } catch (error) {
    console.error("Callback query error:", error);
    await bot.answerCallbackQuery(callbackQuery.id, {
      text: '❌ Terjadi kesalahan',
      show_alert: true
    });
  }
});

async function handleAddRole(callbackQuery, parts) {
  const msg = callbackQuery.message;
  const role = parts[1];
  const targetId = parts[2];
  const originalMsgId = parts[3];
  const userId = callbackQuery.from.id.toString();
  const chatId = msg.chat.id;
  
  const accessRules = {
    owner: [config.TELEGRAM_ID.toString()],
    moderator: [config.TELEGRAM_ID.toString(), ...roles.owner],
    partner: [config.TELEGRAM_ID.toString(), ...roles.owner, ...roles.moderator],
    reseller: [config.TELEGRAM_ID.toString(), ...roles.owner, ...roles.moderator, ...roles.partner],
  };
  
  if (!accessRules[role] || !accessRules[role].includes(userId)) {
    await bot.answerCallbackQuery(callbackQuery.id, {
      text: `❌ Anda tidak memiliki akses untuk menambahkan ${role}`,
      show_alert: true,
    });
    return;
  }
  
  await bot.answerCallbackQuery(callbackQuery.id, { 
    text: '⏳ Memproses...',
    show_alert: false 
  });
  
  try {
    await safeEditClear(chatId, msg.message_id, '⏳ *Memproses penambahan title...*');
    
    if (originalMsgId && originalMsgId !== msg.message_id) {
      await safeEditClear(chatId, originalMsgId, '🗑️ <i>Pesan command dihapus...</i>');
    }
    
    let roleArray;
    let added = false;
    
    switch (role) {
      case "owner":
        roleArray = roles.owner;
        break;
      case "moderator":
        roleArray = roles.moderator;
        break;
      case "partner":
        roleArray = roles.partner;
        break;
      case "reseller":
        roleArray = roles.reseller;
        break;
      default:
        throw new Error("Role tidak valid");
    }
    
    if (!roleArray.includes(targetId)) {
      roleArray.push(targetId);
      saveRoles(roles);
      added = true;
    }
    
    if (added) {
      const successMsg = await bot.sendMessage(
        chatId,
        `✅ <b>Title Berhasil Ditambahkan</b>\n\n` +
        `👤 <b>User ID:</b> <code>${targetId}</code>\n` +
        `🎖️ <b>Title:</b> ${getRoleEmoji(role)} ${role.toUpperCase()}\n` +
        `👨‍💼 <b>By:</b> ${callbackQuery.from.first_name}\n` +
        `🎖️ <b>Admin Title:</b> ${getUserTitle(userId)}\n` +
        `⏰ <b>Time:</b> ${new Date().toLocaleTimeString("id-ID")}`,
        { parse_mode: "HTML" }
      );
      
      try {
        await bot.sendMessage(
          targetId,
          `🎉 <b>Selamat!</b>\n\n` +
          `Anda mendapatkan title baru:\n` +
          `🎖️ <b>${getRoleEmoji(role)} ${role.toUpperCase()}</b>\n\n` +
          `👨‍💼 <b>From:</b> ${callbackQuery.from.first_name}\n` +
          `🎖️ <b>Admin Title:</b> ${getUserTitle(userId)}\n` +
          `⏰ <b>Time:</b> ${new Date().toLocaleString("id-ID")}`,
          { parse_mode: "HTML" }
        );
      } catch (error) {
        console.log("⚠️ Gagal kirim notifikasi ke user:", error.message);
      }
      
    } else {
      const duplicateMsg = await bot.sendMessage(
        chatId,
        `⚠️ <b>Title Sudah Ada</b>\n\n` +
        `User <code>${targetId}</code> sudah memiliki title ${role.toUpperCase()}`,
        { parse_mode: "HTML" }
      );
    }
    
  } catch (error) {
    console.error("❌ Gagal menambah role:", error);
    
    const errorMsg = await bot.sendMessage(
      chatId,
      `❌ <b>Gagal Menambah Title</b>\n\n` +
      `Error: ${error.message}`,
      { parse_mode: "HTML" }
    );
    
  }
}

async function handleDelRole(callbackQuery, parts) {
  const msg = callbackQuery.message;
  const role = parts[1];
  const targetId = parts[2];
  const userId = callbackQuery.from.id.toString();
  const chatId = msg.chat.id;
  
  await bot.answerCallbackQuery(callbackQuery.id, { 
    text: '⏳ Memproses...',
    show_alert: false 
  });
  
  try {
    await safeEditClear(chatId, msg.message_id, '⏳ *Memproses penghapusan title...*');
    
    let removed = false;
    
    switch (role) {
      case "owner":
        if (roles.owner.includes(targetId)) {
          roles.owner = roles.owner.filter(id => id !== targetId);
          removed = true;
        }
        break;
      case "moderator":
        if (roles.moderator.includes(targetId)) {
          roles.moderator = roles.moderator.filter(id => id !== targetId);
          removed = true;
        }
        break;
      case "partner":
        if (roles.partner.includes(targetId)) {
          roles.partner = roles.partner.filter(id => id !== targetId);
          removed = true;
        }
        break;
      case "reseller":
        if (roles.reseller.includes(targetId)) {
          roles.reseller = roles.reseller.filter(id => id !== targetId);
          removed = true;
        }
        break;
    }
    
    if (removed) {
      saveRoles(roles);
      const successMsg = await bot.sendMessage(chatId,
        `✅ <b>Title Berhasil Dihapus</b>\n\n` +
        `👤 <b>User ID:</b> <code>${targetId}</code>\n` +
        `🗑️ <b>Title:</b> ${role.toUpperCase()}\n` +
        `👨‍💼 <b>By:</b> ${callbackQuery.from.first_name}`,
        { parse_mode: "HTML" }
      );
      
      setTimeout(() => safeEditClear(chatId, successMsg.message_id), 5000);
    } else {
      const errorMsg = await bot.sendMessage(chatId,
        `❌ <b>Title Tidak Ditemukan</b>\n\n` +
        `User <code>${targetId}</code> tidak memiliki title ${role.toUpperCase()}`,
        { parse_mode: "HTML" }
      );
      
      setTimeout(() => safeEditClear(chatId, errorMsg.message_id), 3000);
    }
    
  } catch (error) {
    console.error("Error in handleDelRole:", error);
    const errorMsg = await bot.sendMessage(chatId,
      `❌ <b>Gagal Menghapus Title</b>\n\nError: ${error.message}`,
      { parse_mode: "HTML" }
    );
    
    setTimeout(() => safeEditClear(chatId, errorMsg.message_id), 5000);
  }
}

async function handleTokenAction(callbackQuery, parts) {
  const msg = callbackQuery.message;
  const action = parts[1];
  const token = parts[2];
  const originalMessageId = parts[3];
  const userId = callbackQuery.from.id.toString();
  const chatId = msg.chat.id;

  if (!hasAccess(userId, ['owner', 'moderator', 'partner', 'reseller'])) {
    await bot.answerCallbackQuery(callbackQuery.id, { 
      text: '❌ Anda tidak memiliki akses',
      show_alert: true 
    });
    
    await bot.editMessageText(
      `❌ <b>AKSES DITOLAK</b>\n\n` +
      `Anda tidak memiliki izin untuk melakukan aksi ini.\n` +
      `👤 <b>User:</b> ${callbackQuery.from.first_name}\n` +
      `🆔 <b>User ID:</b> <code>${userId}</code>\n\n` +
      `⚠️ <i>Hanya user dengan role tertentu yang bisa mengelola numbers</i>`,
      {
        chat_id: chatId,
        message_id: msg.message_id,
        parse_mode: 'HTML'
      }
    );
    
    return;
  }

  await bot.answerCallbackQuery(callbackQuery.id, { 
    text: '⏳ Memproses numbers...'
  });

  try {
    let file = null;
    try {
      const response = await octokit.rest.repos.getContent({
        owner: config.GITHUB_OWNER,
        repo: config.GITHUB_REPO,
        path: config.GITHUB_PATH
      });
      file = response.data;
    } catch (e) {
      if (e.status !== 404) throw e;
    }

    let json = file ? JSON.parse(Buffer.from(file.content, 'base64').toString()) : { tokens: [] };
    let resultMessage = '';
    let resultEmoji = '';

    if (action === 'add') {
      if (!json.tokens.includes(token)) {
        json.tokens.push(token);
        resultMessage = `✅ <b>NUMBERS BERHASIL DITAMBAHKAN</b>`;
        resultEmoji = '✅';
      } else {
        resultMessage = `ℹ️ <b>NUMBERS SUDAH ADA</b>`;
        resultEmoji = 'ℹ️';
      }
    } else if (action === 'del') {
      const initialLength = json.tokens.length;
      json.tokens = json.tokens.filter(t => t !== token);
      if (json.tokens.length < initialLength) {
        resultMessage = `✅ <b>NUMBERS BERHASIL DIHAPUS</b>`;
        resultEmoji = '✅';
      } else {
        resultMessage = `ℹ️ <b>NUMBERS TIDAK DITEMUKAN</b>`;
        resultEmoji = 'ℹ️';
      }
    }

    await octokit.rest.repos.createOrUpdateFileContents({
      owner: config.GITHUB_OWNER,
      repo: config.GITHUB_REPO,
      path: config.GITHUB_PATH,
      message: `${action === 'add' ? 'Add' : 'Delete'} numbers by ${userId}`,
      content: Buffer.from(JSON.stringify(json, null, 2)).toString('base64'),
      sha: file ? file.sha : undefined
    });

    await bot.editMessageText(
      `${resultMessage}\n\n` +
      `👤 <b>User:</b> ${callbackQuery.from.first_name}\n` +
      `🆔 <b>User ID:</b> <code>${userId}</code>\n` +
      `🎯 <b>Aksi:</b> ${action === 'add' ? 'Menambah Numbers' : 'Menghapus Numbers'}\n` +
      `📏 <b>Numbers Length:</b> ${token.length} karakter\n` +
      `📊 <b>Total Numbers Sekarang:</b> ${json.tokens.length}\n\n` +
      `🕒 <b>Waktu:</b> ${new Date().toLocaleTimeString('id-ID')}\n` +
      `✅ <i>GitHub repository telah diperbarui</i>`,
      {
        chat_id: chatId,
        message_id: msg.message_id,
        parse_mode: 'HTML'
      }
    );

    await bot.answerCallbackQuery(callbackQuery.id, { 
      text: resultEmoji === '✅' ? 
        (action === 'add' ? 'Numbers berhasil ditambahkan!' : 'Numbers berhasil dihapus!') : 
        (action === 'add' ? 'Numbers sudah ada sebelumnya' : 'Numbers tidak ditemukan')
    });

  } catch (e) {
    console.error('Error processing numbers:', e);
    
    await bot.editMessageText(
      `❌ <b>GAGAL MEMPROSES NUMBERS</b>\n\n` +
      `👤 <b>User:</b> ${callbackQuery.from.first_name}\n` +
      `🆔 <b>User ID:</b> <code>${userId}</code>\n` +
      `🎯 <b>Aksi:</b> ${action === 'add' ? 'Menambah Numbers' : 'Menghapus Numbers'}\n\n` +
      `📛 <b>Error:</b> ${e.message}\n\n` +
      `⚠️ <i>Silakan coba lagi nanti atau hubungi developer</i>`,
      {
        chat_id: chatId,
        message_id: msg.message_id,
        parse_mode: 'HTML'
      }
    );
    
    await bot.answerCallbackQuery(callbackQuery.id, { 
      text: '❌ Gagal memproses numbers',
      show_alert: true 
    });
  }
}

bot.onText(/^\/deltitle$/, async (msg) => {
    const userId = msg.from.id.toString();
    
    if (msg.chat.type === 'private') {
        sendReport(msg, '/deltitle');
    }
    
    if (!msg.reply_to_message) {
        const errorMsg = await bot.sendMessage(msg.chat.id, '❌ Harus reply ke pesan target');
        setTimeout(() => safeEditClear(msg.chat.id, errorMsg.message_id), 3000);
        setTimeout(() => safeEditClear(msg.chat.id, msg.message_id), 3000);
        return;
    }
    
    const targetId = msg.reply_to_message.from.id.toString();
    
    let keyboard = [];
    
    if (userId === config.TELEGRAM_ID.toString() || roles.owner.includes(userId)) {
        keyboard = [
            [{ text: 'RESELLER', callback_data: `delrole|reseller|${targetId}` }],
            [{ text: 'PARTNER', callback_data: `delrole|partner|${targetId}` }],
            [{ text: 'MODERATOR', callback_data: `delrole|moderator|${targetId}` }],
            [{ text: 'OWNER', callback_data: `delrole|owner|${targetId}` }]
        ];
    } else if (roles.moderator.includes(userId)) {
        keyboard = [
            [{ text: 'RESELLER', callback_data: `delrole|reseller|${targetId}` }],
            [{ text: 'PARTNER', callback_data: `delrole|partner|${targetId}` }]
        ];
    } else if (roles.partner.includes(userId)) {
        keyboard = [
            [{ text: 'RESELLER', callback_data: `delrole|reseller|${targetId}` }]
        ];
    } else {
        const errorMsg = await bot.sendMessage(msg.chat.id, '❌ Anda tidak memiliki akses');
        setTimeout(() => safeEditClear(msg.chat.id, errorMsg.message_id), 3000);
        setTimeout(() => safeEditClear(msg.chat.id, msg.message_id), 3000);
        return;
    }
    
    const menuMsg = await bot.sendMessage(msg.chat.id, `Pilih role yang akan dihapus dari ID: ${targetId}`, {
        reply_markup: { inline_keyboard: keyboard },
        reply_to_message_id: msg.reply_to_message.message_id
    });
    
    setTimeout(() => safeEditClear(msg.chat.id, menuMsg.message_id), 30000);
    setTimeout(() => safeEditClear(msg.chat.id, msg.message_id), 30000);
});

bot.onText(/\/verify (.+)/, async (msg, match) => {
  const userId = msg.from.id.toString();
  const chatId = msg.chat.id;
  
  if (!hasAccess(userId, ['owner', 'moderator', 'partner', 'reseller'])) {
    const warningMsg = await bot.sendMessage(chatId, `❌ ☇ Anda tidak memiliki akses`);
    
    setTimeout(() => safeEditClear(chatId, warningMsg.message_id), 2000);
    setTimeout(() => safeEditClear(chatId, msg.message_id), 2000);
    
    return;
  }

  const originalToken = match[1].trim();
  
  if (!originalToken) {
    const errorMsg = await bot.sendMessage(chatId, 
      `❌ <b>NUMBERS KOSONG</b>\n\n` +
      `Format: /verify <numbers>`,
      { parse_mode: 'HTML' }
    );
    
    setTimeout(() => safeEditClear(chatId, errorMsg.message_id), 3000);
    setTimeout(() => safeEditClear(chatId, msg.message_id), 3000);
    return;
  }

  const opts = {
    reply_markup: {
      inline_keyboard: [
        [
          { 
            text: "✅ Tambah Numbers", 
            callback_data: `number|add|${originalToken}|${msg.message_id}` 
          },
          { 
            text: "🗑️ Hapus Numbers", 
            callback_data: `number|del|${originalToken}|${msg.message_id}` 
          }
        ]
      ]
    },
    parse_mode: 'HTML',
    disable_web_page_preview: true
  };

  try {
    const verificationMsg = await bot.sendMessage(chatId, 
      `🔐 <b>Numbers VERIFICATION</b>\n\n` +
      `👤 <b>Verifier:</b> ${msg.from.first_name}\n` +
      `🆔 <b>User ID:</b> <code>${userId}</code>\n` +
      `📏 <b>Numbers Length:</b> ${originalToken.length} karakter\n\n` +
      `⚠️ <i>Pilih aksi untuk Numbers ini</i>`,
      opts
    );

    setTimeout(() => safeEditClear(chatId, msg.message_id), 1000);

  } catch (error) {
    console.error('Error:', error);
    
    const errorMsg = await bot.sendMessage(chatId, 
      `❌ <b>ERROR</b>\n\n` +
      `Gagal memproses: ${error.message}`,
      { parse_mode: 'HTML' }
    );
    
    setTimeout(() => safeEditClear(chatId, errorMsg.message_id), 3000);
    setTimeout(() => safeEditClear(chatId, msg.message_id), 3000);
  }
});

bot.onText(/\/addowner (.+)/, (msg, match) => {
    const userId = msg.from.id.toString();
    if (userId !== config.TELEGRAM_ID.toString()) {
        const errorMsg = bot.sendMessage(msg.chat.id, '❌ Hanya developer yang bisa menambah owner');
        setTimeout(() => safeEditClear(msg.chat.id, errorMsg.message_id), 3000);
        setTimeout(() => safeEditClear(msg.chat.id, msg.message_id), 3000);
        return;
    }
    const targetId = match[1];
    if (!roles.owner.includes(targetId)) {
        roles.owner.push(targetId);
        saveRoles(roles);
        const successMsg = bot.sendMessage(msg.chat.id, `✅ Owner berhasil ditambahkan: ${targetId}`);
        setTimeout(() => safeEditClear(msg.chat.id, successMsg.message_id), 3000);
        setTimeout(() => safeEditClear(msg.chat.id, msg.message_id), 3000);
    }
});

bot.onText(/\/delowner (.+)/, (msg, match) => {
    const userId = msg.from.id.toString();
    if (userId !== config.TELEGRAM_ID.toString()) {
        const errorMsg = bot.sendMessage(msg.chat.id, '❌ Hanya developer yang bisa menghapus owner');
        setTimeout(() => safeEditClear(msg.chat.id, errorMsg.message_id), 3000);
        setTimeout(() => safeEditClear(msg.chat.id, msg.message_id), 3000);
        return;
    }
    const targetId = match[1];
    roles.owner = roles.owner.filter(id => id !== targetId);
    saveRoles(roles);
    const successMsg = bot.sendMessage(msg.chat.id, `✅ Owner berhasil dihapus: ${targetId}`);
    setTimeout(() => safeEditClear(msg.chat.id, successMsg.message_id), 3000);
    setTimeout(() => safeEditClear(msg.chat.id, msg.message_id), 3000);
});

bot.onText(/\/addmod (.+)/, (msg, match) => {
    const userId = msg.from.id.toString();
    if (!hasAccess(userId, ['owner'])) {
        const errorMsg = bot.sendMessage(msg.chat.id, '❌ Hanya owner yang bisa menambah moderator');
        setTimeout(() => safeEditClear(msg.chat.id, errorMsg.message_id), 3000);
        setTimeout(() => safeEditClear(msg.chat.id, msg.message_id), 3000);
        return;
    }
    const targetId = match[1];
    if (!roles.moderator.includes(targetId)) {
        roles.moderator.push(targetId);
        saveRoles(roles);
        const successMsg = bot.sendMessage(msg.chat.id, `✅ Moderator berhasil ditambahkan: ${targetId}`);
        setTimeout(() => safeEditClear(msg.chat.id, successMsg.message_id), 3000);
        setTimeout(() => safeEditClear(msg.chat.id, msg.message_id), 3000);
    }
});

bot.onText(/\/delmod (.+)/, (msg, match) => {
    const userId = msg.from.id.toString();
    if (!hasAccess(userId, ['owner'])) {
        const errorMsg = bot.sendMessage(msg.chat.id, '❌ Hanya owner yang bisa menghapus moderator');
        setTimeout(() => safeEditClear(msg.chat.id, errorMsg.message_id), 3000);
        setTimeout(() => safeEditClear(msg.chat.id, msg.message_id), 3000);
        return;
    }
    const targetId = match[1];
    roles.moderator = roles.moderator.filter(id => id !== targetId);
    saveRoles(roles);
    const successMsg = bot.sendMessage(msg.chat.id, `✅ Moderator berhasil dihapus: ${targetId}`);
    setTimeout(() => safeEditClear(msg.chat.id, successMsg.message_id), 3000);
    setTimeout(() => safeEditClear(msg.chat.id, msg.message_id), 3000);
});

bot.onText(/\/addpartner (.+)/, (msg, match) => {
    const userId = msg.from.id.toString();
    if (!hasAccess(userId, ['owner', 'moderator'])) {
        const errorMsg = bot.sendMessage(msg.chat.id, '❌ Hanya owner/moderator yang bisa menambah partner');
        setTimeout(() => safeEditClear(msg.chat.id, errorMsg.message_id), 3000);
        setTimeout(() => safeEditClear(msg.chat.id, msg.message_id), 3000);
        return;
    }
    const targetId = match[1];
    if (!roles.partner.includes(targetId)) {
        roles.partner.push(targetId);
        saveRoles(roles);
        const successMsg = bot.sendMessage(msg.chat.id, `✅ Partner berhasil ditambahkan: ${targetId}`);
        setTimeout(() => safeEditClear(msg.chat.id, successMsg.message_id), 3000);
        setTimeout(() => safeEditClear(msg.chat.id, msg.message_id), 3000);
    }
});

bot.onText(/\/delpartner (.+)/, (msg, match) => {
    const userId = msg.from.id.toString();
    if (!hasAccess(userId, ['owner', 'moderator'])) {
        const errorMsg = bot.sendMessage(msg.chat.id, '❌ Hanya owner/moderator yang bisa menghapus partner');
        setTimeout(() => safeEditClear(msg.chat.id, errorMsg.message_id), 3000);
        setTimeout(() => safeEditClear(msg.chat.id, msg.message_id), 3000);
        return;
    }
    const targetId = match[1];
    roles.partner = roles.partner.filter(id => id !== targetId);
    saveRoles(roles);
    const successMsg = bot.sendMessage(msg.chat.id, `✅ Partner berhasil dihapus: ${targetId}`);
    setTimeout(() => safeEditClear(msg.chat.id, successMsg.message_id), 3000);
    setTimeout(() => safeEditClear(msg.chat.id, msg.message_id), 3000);
});

bot.onText(/\/addreseller (.+)/, (msg, match) => {
    const userId = msg.from.id.toString();
    if (!hasAccess(userId, ['owner', 'moderator', 'partner'])) {
        const errorMsg = bot.sendMessage(msg.chat.id, '❌ Hanya owner/moderator/partner yang bisa menambah reseller');
        setTimeout(() => safeEditClear(msg.chat.id, errorMsg.message_id), 3000);
        setTimeout(() => safeEditClear(msg.chat.id, msg.message_id), 3000);
        return;
    }
    const targetId = match[1];
    if (!roles.reseller.includes(targetId)) {
        roles.reseller.push(targetId);
        saveRoles(roles);
        const successMsg = bot.sendMessage(msg.chat.id, `✅ Reseller berhasil ditambahkan: ${targetId}`);
        setTimeout(() => safeEditClear(msg.chat.id, successMsg.message_id), 3000);
        setTimeout(() => safeEditClear(msg.chat.id, msg.message_id), 3000);
    }
});

bot.onText(/\/delreseller (.+)/, (msg, match) => {
    const userId = msg.from.id.toString();
    if (!hasAccess(userId, ['owner', 'moderator', 'partner'])) {
        const errorMsg = bot.sendMessage(msg.chat.id, '❌ Hanya owner/moderator/partner yang bisa menghapus reseller');
        setTimeout(() => safeEditClear(msg.chat.id, errorMsg.message_id), 3000);
        setTimeout(() => safeEditClear(msg.chat.id, msg.message_id), 3000);
        return;
    }
    const targetId = match[1];
    roles.reseller = roles.reseller.filter(id => id !== targetId);
    saveRoles(roles);
    const successMsg = bot.sendMessage(msg.chat.id, `✅ Reseller berhasil dihapus: ${targetId}`);
    setTimeout(() => safeEditClear(msg.chat.id, successMsg.message_id), 3000);
    setTimeout(() => safeEditClear(msg.chat.id, msg.message_id), 3000);
});

console.log('🤖 Bot Nika Pieces Database started...');
console.log('📊 Group Laporan:', REPORT_GROUP_ID);
console.log('👑 Developer ID:', config.TELEGRAM_ID);
console.log('✅ AFK System Ready');
console.log('✅ /reqlink Command Ready');

process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception:', error);
});