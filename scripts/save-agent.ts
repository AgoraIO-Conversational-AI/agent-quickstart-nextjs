import { buildAgent, createClient } from '../lib/rtc-agent';

async function main() {
  const saved = await buildAgent(createClient()).save({ name: 'Ada' });
  console.log(`AGORA_SAVED_AGENT_ID=${saved.id}`);
}

main().catch((error) => {
  console.error('Could not save Ada.', error.message);
  process.exitCode = 1;
});
