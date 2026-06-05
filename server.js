require('dotenv').config();
const express = require('express');
const app = express();
const mysql = require("mysql2/promise");
const axios = require('axios');
const path = require('path');


const dbConfig = {
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
};

const TELEGRAM_TOKEN = process.env.TELEGRAM_TOKEN;
const CHAT_ID = process.env.CHAT_ID;

// เพิ่ม middleware เพื่อให้รับ JSON จากหน้าเว็บได้ (ใส่ไว้ด้านบนๆ ของไฟล์)
app.use(express.json());

// สร้าง Endpoint สำหรับรับเรื่องแจ้งซ่อมใหม่
app.post("/api/job/new", async (req, res) => {
  const { title, reporter, loc, priority, phone, note } = req.body;
  let connection;

  try {
    // 1. เชื่อมต่อฐานข้อมูล
    connection = await mysql.createConnection(dbConfig);

    // 2. ส่วนการบันทึกลง Database (MariaDB)
    // หมายเหตุ: ตรวจสอบชื่อ Table และ Column ให้ตรงกับ DB จริงของคุณ
    const sql = `
      INSERT INTO ant_job_request (
        job_request_date, 
        job_request_time, 
        job_request_note, 
        ds_department_tech_type_id, 
        job_status_haste, 
        job_staff_name_manual, 
        job_phone
      ) VALUES (CURDATE(), CURTIME(), ?, ?, ?, ?, ?)
    `;

    // ทำการ Execute คำสั่ง SQL
    // หมายเหตุ: ค่า loc และ priority ในหน้าเว็บอาจต้องแปลงเป็น ID ตามที่ DB ต้องการ
    const [result] = await connection.execute(sql, [
      title + (note ? " : " + note : ""), // รวมหัวข้อกับหมายเหตุ
      loc,      // คาดว่าเป็น ID ของแผนก
      priority, // คาดว่าเป็น ID ความเร่งด่วน
      reporter, // ชื่อผู้แจ้ง
      phone     // เบอร์โทร
    ]);

    const newId = result.insertId; // ดึง ID ล่าสุดที่เพิ่งบันทึก

    // 3. ส่วนของ Telegram (ส่งหลังจากบันทึกสำเร็จ)
    const priorityText = { high: "ด่วน", medium: "ปานกลาง", low: "ปกติ" };
    const message = `
<b>🚨 แจ้งซ่อมใหม่ (บันทึกสำเร็จ)</b>
━━━━━━━━━━━━━━
🆔 <b>ID:</b> ${newId}
📝 <b>ปัญหา:</b> ${escapeHTML(title)}
📍 <b>แผนก:</b> ${escapeHTML(loc)}
⚠️ <b>ความเร่งด่วน:</b> ${priorityText[priority] || priority}
👤 <b>ผู้แจ้ง:</b> ${escapeHTML(reporter)}
📞 <b>เบอร์:</b> ${escapeHTML(phone)}
💬 <b>หมายเหตุ:</b> ${escapeHTML(note || "-")}
    `;

    await sendTelegram(message);
    
    res.json({ success: true, message: "บันทึกข้อมูลและส่งแจ้งเตือนเรียบร้อย", jobId: newId });

  } catch (error) {
    console.error("Error:", error);
    res.status(500).json({ error: "Failed to save data and send message" });
  } finally {
    if (connection) await connection.end(); // ปิดการเชื่อมต่อเสมอ
  }
});

// กันส่งซ้ำ
let lastSentId = 0;

// ป้องกัน HTML พัง
function escapeHTML(text = "") {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

// ส่ง Telegram
async function sendTelegram(message) {
  try {
    await axios.post(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`, {
      chat_id: CHAT_ID,
      text: message,
      parse_mode: "HTML"
    });
  } catch (error) {
    console.error("Telegram error:", error.message);
  }
}

 // หน้าเว็บ
app.get('/dashboard', (req, res) => {
    res.sendFile(path.join(__dirname, 'public/index.html'));
});

app.use(express.static('public'));

// แก้ไขการส่งไฟล์ (ตรวจเช็ค Path ให้ดี)
app.get('/public', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'repair.html'));
});

// Endpoint ดึงข้อมูลจาก MariaDB
app.get("/job", async (req, res) => {
  let connection;
  try {
    connection = await mysql.createConnection(dbConfig);
    const [rows] = await connection.execute(`
            SELECT ajr.job_request_id, ajr.job_request_date,ajr.job_request_time, jrt.job_request_type_name,
                  adt.ds_department_tech_name, jsh.job_status_haste_name, ajr.job_request_time,
                  ajr.job_request_note, CONCAT(apm.title, apm.name, ' ', apm.sname) AS staff_name, 
                  ajr.job_phone
            FROM ant_job_request ajr
            JOIN ant_job_request_type jrt ON ajr.job_request_type = jrt.job_request_type_id
            JOIN ant_department_tech adt ON ajr.ds_department_tech_type_id = adt.ds_department_tech_id
            JOIN ant_job_status_haste jsh ON ajr.job_status_haste = jsh.job_status_haste_id
            JOIN ant_people_main apm ON ajr.job_staff = apm.people_main_id
             WHERE DATE(ajr.job_request_date) = '2026-04-20'
            ORDER BY ajr.job_request_id DESC
    `);

    // ส่ง Telegram
    for (const row of rows) {
    if (row.job_request_id > lastSentId) {
        lastSentId = row.job_request_id;

  const date = new Date(row.job_request_date);
  const dateStr = date.toLocaleDateString("th-TH");

  const message = `
    <b>🚨 แจ้งซ่อมใหม่</b>
    ━━━━━━━━━━━━━━
    🆔 <b>ID:</b> ${row.job_request_id}
    📅 <b>วันที่:</b> ${dateStr} ${row.job_request_time}
    📝 <b>ปัญหา:</b> ${escapeHTML(row.job_request_note)}
    📍 <b>แผนก:</b> ${row.ds_department_tech_name}
    ⚠️ <b>ความเร่งด่วน:</b> ${row.job_status_haste_name}
    👤 <b>ผู้แจ้ง:</b> ${row.staff_name}
    📞 <b>เบอร์:</b> ${row.job_phone}
    `;

  await sendTelegram(message);
}
    }

    res.json(rows);
  } catch (error) {
    console.error("Database error:", error);
    res.status(500).json({ error: "Database connection failed" });
  } finally {
    if (connection) await connection.end();
  }
});



app.listen(3000, () => {
  console.log('Server running at http://localhost:3000');
});
