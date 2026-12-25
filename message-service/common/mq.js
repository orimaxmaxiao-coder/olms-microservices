// RabbitMQ helper: one topic exchange "olms.events" shared by all services.
// publish('course.created', {...})  ->  every queue bound to 'course.*' receives it.
import amqp from 'amqplib';

const EXCHANGE = 'olms.events';
let channel;
// counters shown on the admin "System status" page
export const mqStats = { connected: false, published: 0, handled: 0, failed: 0, lastEventAt: null };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function connectMq() {
  const url = process.env.RABBITMQ_URL || 'amqp://guest:guest@rabbitmq:5672';
  for (let i = 1; ; i++) {
    try {
      const conn = await amqp.connect(url);
      channel = await conn.createChannel();
      await channel.assertExchange(EXCHANGE, 'topic', { durable: true });
      conn.on('close', () => {
        console.error('[mq] connection closed, exiting so Docker restarts the service');
        process.exit(1);
      });
      mqStats.connected = true;
      console.log('[mq] connected to RabbitMQ');
      return channel;
    } catch (err) {
      if (i >= 30) throw err;
      console.log(`[mq] waiting for RabbitMQ (${err.code || err.message})...`);
      await sleep(2000);
    }
  }
}

export function publish(routingKey, payload) {
  channel.publish(EXCHANGE, routingKey, Buffer.from(JSON.stringify(payload)), { persistent: true, contentType: 'application/json' });
  mqStats.published++;
  mqStats.lastEventAt = new Date();
  console.log(`[mq] published ${routingKey}`, JSON.stringify(payload));
}

// queueName is per service (durable, so events wait while the service is down)
export async function subscribe(queueName, patterns, handler) {
  await channel.assertQueue(queueName, { durable: true });
  for (const p of patterns) await channel.bindQueue(queueName, EXCHANGE, p);
  await channel.consume(queueName, async (msg) => {
    if (!msg) return;
    const key = msg.fields.routingKey;
    try {
      await handler(key, JSON.parse(msg.content.toString()));
      channel.ack(msg);
      mqStats.handled++;
      mqStats.lastEventAt = new Date();
      console.log(`[mq] handled ${key}`);
    } catch (err) {
      mqStats.failed++;
      console.error(`[mq] failed ${key}:`, err.message);
      channel.nack(msg, false, false); // drop it instead of looping forever
    }
  });
}
