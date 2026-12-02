'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs'),path=require('node:path');
test('lista de tarefas sinaliza somente gravações válidas, sem expor caminhos privados',()=>{
  const source=fs.readFileSync(path.join(__dirname,'../src/controllers/tasks.controller.js'),'utf8');
  const match=source.match(/const BASE_QUERY = `([\s\S]*?)`;/);
  assert.ok(match,'SQL de lista não encontrado');
  const db=new DatabaseSync(':memory:');
  try{
    db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT,avatar TEXT,position TEXT);
      CREATE TABLE tasks(id TEXT PRIMARY KEY,title TEXT,assignee_id TEXT,validator_id TEXT,final_validator_id TEXT,created_by TEXT);
      CREATE TABLE task_comments(id TEXT PRIMARY KEY,task_id TEXT,type TEXT);
      CREATE TABLE task_comment_attachments(id TEXT PRIMARY KEY,comment_id TEXT,file_path TEXT,file_type TEXT);`);
    db.prepare('INSERT INTO tasks(id,title) VALUES(?,?)').run('t-1','Teste com voz');
    db.prepare('INSERT INTO tasks(id,title) VALUES(?,?)').run('t-2','Teste sem voz');
    db.prepare('INSERT INTO task_comments(id,task_id,type) VALUES(?,?,?)').run('c-1','t-1','voice_briefing');
    db.prepare('INSERT INTO task_comment_attachments(id,comment_id,file_path,file_type) VALUES(?,?,?,?)').run('a-1','c-1','segredo.webm','audio/webm');
    db.prepare('INSERT INTO task_comments(id,task_id,type) VALUES(?,?,?)').run('c-2','t-1','comment');
    db.prepare('INSERT INTO task_comment_attachments(id,comment_id,file_path,file_type) VALUES(?,?,?,?)').run('a-2','c-2','documento.pdf','application/pdf');
    const rows=db.prepare(match[1]+' ORDER BY t.id').all();
    assert.equal(rows[0].voice_briefing_count,1);
    assert.equal(rows[1].voice_briefing_count,0);
    assert.equal('file_path' in rows[0],false);
  }finally{db.close();}
});
