const isProd = process.env.NODE_ENV === 'production';


export const TELEGRAM_GROUP_ID = isProd ? '-1001896733920' : '-1003132818529';

export const GROUP_URL = isProd ? 'https://t.me/english_with_Shamsiddinov' : 'https://t.me/bunyod_englishdemo';

// telegramga malumotlarni saqlash uchun private kanal
export const SAVED_TELEGRAM_CHANNEL_ID = isProd ? '-1002526079208' : '-1003010800585';