
const { MongoClient, ServerApiVersion } = require('mongodb');
const uri = "mongodb://anirban:xjXJYdPnBtU4rOmR@ac-nrx290q-shard-00-00.0zdslb3.mongodb.net:27017,ac-nrx290q-shard-00-01.0zdslb3.mongodb.net:27017,ac-nrx290q-shard-00-02.0zdslb3.mongodb.net:27017/?ssl=true&replicaSet=atlas-xhk60z-shard-0&authSource=admin&appName=Cluster0";

const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  }
});

async function run() {
  try {
   
    await client.connect();
   
    await client.db("admin").command({ ping: 1 });
    console.log("Pinged your deployment. You successfully connected to MongoDB!");
  } finally {
   
    await client.close();
  }
}
run().catch(console.dir);
