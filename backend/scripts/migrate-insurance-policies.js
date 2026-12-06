import 'dotenv/config';
import mongoose from 'mongoose';
import InsurancePolicy from '../src/models/InsurancePolicy.js';

async function main() {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not configured');
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });

  try {
    const indexes = await InsurancePolicy.collection.indexes();
    const legacyIndexes = indexes.filter(
      (index) =>
        index.unique &&
        Object.keys(index.key).length === 1 &&
        index.key.siteId === 1,
    );

    for (const index of legacyIndexes) {
      await InsurancePolicy.collection.dropIndex(index.name);
      console.log(`Removed legacy unique policy index: ${index.name}`);
    }

    await InsurancePolicy.createIndexes();
    console.log(
      legacyIndexes.length
        ? 'Insurance policy indexes now support multiple policies per site.'
        : 'No legacy single-policy index found; current indexes are in place.',
    );
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
