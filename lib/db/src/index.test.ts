import test from "node:test";
import assert from "node:assert/strict";
import { resolveDatabaseUrl, useTransactionPoolerOnServerless } from "@workspace/db";

test("production always uses the restricted Campus Live database URL", () => {
  assert.equal(
    resolveDatabaseUrl({
      NODE_ENV: "production",
      DATABASE_URL: "postgres://platform-owner:secret@db.example.test/campus",
      CAMPUS_DATABASE_URL: "postgres://campus-runtime:secret@db.example.test/campus",
    }),
    "postgres://campus-runtime:secret@db.example.test/campus",
  );
});

test("production refuses to fall back to the platform URL", () => {
  assert.throws(
    () => resolveDatabaseUrl({
      NODE_ENV: "production",
      DATABASE_URL: "postgres://platform-owner:secret@db.example.test/campus",
    }),
    /refusing to use the platform database connection/,
  );
});

test("development uses DATABASE_URL instead of the production connection", () => {
  assert.equal(
    resolveDatabaseUrl({
      NODE_ENV: "development",
      DATABASE_URL: "postgres://campus-app:secret@localhost/campus",
      CAMPUS_DATABASE_URL: "postgres://campus-runtime:secret@prod.example.test/campus",
    }),
    "postgres://campus-app:secret@localhost/campus",
  );
});

test("development refuses to fall back to the production connection", () => {
  assert.throws(
    () => resolveDatabaseUrl({
      NODE_ENV: "development",
      CAMPUS_DATABASE_URL: "postgres://campus-runtime:secret@prod.example.test/campus",
    }),
    /DATABASE_URL must be set/,
  );
});

const sessionPoolerUrl =
  "postgresql://campus_app.ref:secret@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres?sslmode=require";

test("on Vercel a Supabase session-pooler URL is switched to the transaction pooler", () => {
  assert.equal(
    useTransactionPoolerOnServerless(sessionPoolerUrl, { VERCEL: "1" }),
    "postgresql://campus_app.ref:secret@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres?sslmode=require",
  );
});

test("off Vercel the database URL is left exactly as configured", () => {
  assert.equal(useTransactionPoolerOnServerless(sessionPoolerUrl, {}), sessionPoolerUrl);
});

test("URLs that are not a Supabase session pooler are never rewritten", () => {
  const keep = [
    "postgresql://campus_app.ref:secret@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres",
    "postgresql://postgres:secret@db.ref.supabase.co:5432/postgres",
    "postgresql://campus_app:campus_app@127.0.0.1:5432/campus",
    "not a url",
  ];
  for (const value of keep) {
    assert.equal(useTransactionPoolerOnServerless(value, { VERCEL: "1" }), value);
  }
});
