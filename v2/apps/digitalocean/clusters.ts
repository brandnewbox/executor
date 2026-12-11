// Allow-list of DigitalOcean database cluster fields that agents may see.
// The host decodes each result with this schema and drops every field not named here,
// so passwords, URIs, private_connection, users[] and any field DO adds later stay out.
import { array, boolean, number, object, string } from "apps";

export const SafeConnection = object({
  host: string().optional(),
  port: number().optional(),
  database: string().optional(),
  user: string().optional(),
  ssl: boolean().optional(),
});

export const SafeCluster = object({
  id: string(),
  name: string(),
  engine: string(),
  version: string().optional(),
  region: string().optional(),
  status: string().optional(),
  size: string().optional(),
  num_nodes: number().optional(),
  tags: array(string()).optional(),
  created_at: string().optional(),
  connection: SafeConnection.optional(),
});

export const SafeClusterList = object({ databases: array(SafeCluster) });
