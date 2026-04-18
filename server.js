// ══════════════════════════════════════════════════════
// TapVault Auto Payout Server
// CVT Token automatic transfer jab user withdraw kare
// ══════════════════════════════════════════════════════

const { TonClient, WalletContractV4, internal, toNano, Address, beginCell } = require('@ton/ton');
const { mnemonicToPrivateKey } = require('@ton/crypto');
const { initializeApp } = require('firebase/app');
const { getDatabase, ref, get, update } = require('firebase/database');

// ── ENV Variables (Railway mein set karenge) ──
const MNEMONIC  = process.env.MNEMONIC;
const CVT_TOKEN = 'EQAM2qVFnC1FISRC4CKM54ziAVLNgPzL2bhVEcP1IktrtzVb';
const PORT      = process.env.PORT || 3000;

// ── Firebase Client Config ──
const firebaseConfig = {
  apiKey:            "AIzaSyBIIjGdaPkfYhNEacXhry8WvDN2ObmTRdk",
  authDomain:        "tap-valute.firebaseapp.com",
  databaseURL:       "https://tap-valute-default-rtdb.firebaseio.com",
  projectId:         "tap-valute",
  storageBucket:     "tap-valute.firebasestorage.app",
  messagingSenderId: "533838673672",
  appId:             "1:533838673672:web:4cfe4ecb4cd674eb0ddebd"
};

const firebaseApp = initializeApp(firebaseConfig);
const db = getDatabase(firebaseApp);

// ── TON Client ──
const client = new TonClient({
  endpoint: 'https://toncenter.com/api/v2/jsonRPC'
});

// ── Get wallet from mnemonic ──
async function getWallet() {
  const words = MNEMONIC.trim().split(' ');
  const keyPair = await mnemonicToPrivateKey(words);
  const wallet = WalletContractV4.create({
    publicKey: keyPair.publicKey,
    workchain: 0
  });
  const contract = client.open(wallet);
  return { contract, keyPair };
}

// ── Send CVT Jetton to user ──
async function sendCVT(toAddress, amount) {
  try {
    const { contract, keyPair } = await getWallet();
    const seqno = await contract.getSeqno();

    const jettonAddr = Address.parse(CVT_TOKEN);
    const toAddr = Address.parse(toAddress);

    const transferBody = beginCell()
      .storeUint(0xf8a7ea5, 32)
      .storeUint(0, 64)
      .storeCoins(BigInt(amount) * 1000000n)
      .storeAddress(toAddr)
      .storeAddress(toAddr)
      .storeBit(0)
      .storeCoins(toNano('0.01'))
      .storeBit(0)
      .endCell();

    await contract.sendTransfer({
      seqno,
      secretKey: keyPair.secretKey,
      messages: [
        internal({
          to: jettonAddr,
          value: toNano('0.05'),
          bounce: true,
          body: transferBody
        })
      ]
    });

    console.log(`✅ Sent ${amount} CVT to ${toAddress}`);
    return true;
  } catch (err) {
    console.error('❌ CVT send failed:', err.message);
    return false;
  }
}

// ── Process pending withdrawals ──
async function processPendingWithdrawals() {
  console.log('🔍 Checking pending withdrawals...');
  try {
    const snapshot = await get(ref(db, 'withdrawals'));
    if (!snapshot.exists()) { console.log('✅ No withdrawals'); return; }

    const all = snapshot.val();

    for (const [txId, data] of Object.entries(all)) {
      if (data.status !== 'processing') continue;

      console.log(`💠 Processing: ${data.user} | ${data.cvtAmount} CVT | ${data.toWallet}`);
      await update(ref(db, 'withdrawals/' + txId), { status: 'sending' });

      const success = await sendCVT(data.toWallet, data.cvtAmount);

      if (success) {
        await update(ref(db, 'withdrawals/' + txId), { status: 'completed', completedAt: Date.now() });

        // User payment history update
        if (data.refCode) {
          const paySnap = await get(ref(db, 'payments/' + data.refCode));
          if (paySnap.exists()) {
            for (const [pid, p] of Object.entries(paySnap.val())) {
              if (p.cvtAmount === data.cvtAmount && p.status === 'processing') {
                await update(ref(db, 'payments/' + data.refCode + '/' + pid), { status: 'completed', completedAt: Date.now() });
                break;
              }
            }
          }
        }
        console.log(`✅ Done: ${data.cvtAmount} CVT → ${data.toWallet}`);
      } else {
        await update(ref(db, 'withdrawals/' + txId), { status: 'failed', failedAt: Date.now() });
      }

      await new Promise(r => setTimeout(r, 3000));
    }
  } catch (err) {
    console.error('Error:', err.message);
  }
}

// ── Health check (Railway ke liye) ──
const http = require('http');
http.createServer((req, res) => {
  res.writeHead(200);
  res.end('TapVault Payout Server ✅');
}).listen(PORT, () => console.log(`🚀 Port ${PORT}`));

// ── Main ──
async function main() {
  console.log('🎮 TapVault Auto Payout Started!');
  if (!MNEMONIC) { console.error('❌ MNEMONIC missing!'); return; }
  await processPendingWithdrawals();
  setInterval(processPendingWithdrawals, 30000);
}

main().catch(console.error);
