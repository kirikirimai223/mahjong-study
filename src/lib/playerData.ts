// プレイヤー別スタッツの読み込みと、名寄せの保存
import type { TenhouJson } from '../core/tenhou';
import { supabase } from './supabase';
import type { Alias, Person, StatInput, StoredAi } from './playerStats';

const PAGE = 1000;
/** 1000行ずつ全部読む（PostgREST の上限を超えても取りこぼさない） */
async function all<T>(query: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await query(from, from + PAGE - 1);
    if (error) throw error;
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < PAGE) return out;
  }
}

export type PlayerData = { inputs: StatInput[]; people: Person[]; aliases: Alias[] };

export async function loadPlayerData(): Promise<PlayerData> {
  const [rounds, reviews, people, aliases] = await Promise.all([
    all<{ id: string; game_id: string | null; tenhou_json: TenhouJson; randomized_seats: number[] | null }>((a, b) =>
      supabase.from('study_rounds').select('id, game_id, tenhou_json, randomized_seats').not('tenhou_json', 'is', null).order('created_at').range(a, b)),
    all<{ round_id: string; naga: StoredAi }>((a, b) =>
      supabase.from('study_ai_reviews').select('round_id, naga').not('naga', 'is', null).order('created_at', { ascending: false }).range(a, b)),
    all<Person>((a, b) => supabase.from('study_players').select('id, name').order('name').range(a, b)),
    all<Alias>((a, b) => supabase.from('study_player_aliases').select('alias, player_id').order('alias').range(a, b)),
  ]);
  // 局ごとの解析（新しい順。同じレポートは1つだけ）
  const ai = new Map<string, StoredAi[]>();
  const seen = new Set<string>();
  for (const r of reviews) {
    const key = `${r.round_id} ${r.naga.reportId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    ai.set(r.round_id, [...(ai.get(r.round_id) ?? []), r.naga]);
  }
  const inputs = rounds
    .filter((r) => Array.isArray(r.tenhou_json?.log) && r.tenhou_json.log.length)
    .map((r) => ({ roundId: r.id, gameId: r.game_id, json: r.tenhou_json, unknownHands: r.randomized_seats ?? [], ai: ai.get(r.id) ?? [] }));
  return { inputs, people, aliases };
}

/**
 * 名前（牌譜の名前、または今の人の名前）をまとめて1人にする。
 * into：まとめ先の人の名前。同じ名前の人がいればその人に、いなければ作る。
 * まとめる名前が別の人だった場合は、その人の名前ぐるみ移して、元の人は消す
 */
export async function mergeNames(names: string[], into: string, data: PlayerData) {
  const target = into.trim();
  if (!target) throw new Error('まとめる人の名前を入れてください');
  let person = data.people.find((p) => p.name === target);
  if (!person) {
    const { data: row, error } = await supabase.from('study_players').insert({ name: target }).select('id, name').single();
    if (error) throw error;
    person = row as Person;
  }
  const aliases = new Set<string>();
  const drop: string[] = [];
  for (const n of names.map((x) => x.trim()).filter(Boolean)) {
    const other = data.people.find((p) => p.name === n && p.id !== person!.id);
    if (other) {
      drop.push(other.id);
      aliases.add(other.name);
      for (const a of data.aliases) if (a.player_id === other.id) aliases.add(a.alias);
    } else aliases.add(n); // 牌譜の名前（まとめ先と同じ名前でも、名前を変えたときのために残す）
  }
  if (aliases.size) {
    const { error } = await supabase.from('study_player_aliases').upsert([...aliases].map((alias) => ({ alias, player_id: person!.id })), { onConflict: 'alias' });
    if (error) throw error;
  }
  if (drop.length) {
    const { error } = await supabase.from('study_players').delete().in('id', drop);
    if (error) throw error;
  }
  return person;
}

/** 名前をその人から外す（外した名前は別の人として数える） */
export async function removeAlias(alias: string) {
  const { error } = await supabase.from('study_player_aliases').delete().eq('alias', alias);
  if (error) throw error;
}
export async function renamePerson(id: string, name: string) {
  const { error } = await supabase.from('study_players').update({ name: name.trim() }).eq('id', id);
  if (error) throw error;
}
/** 名寄せをやめる（名前はそれぞれ別の人に戻る） */
export async function deletePerson(id: string) {
  const { error } = await supabase.from('study_players').delete().eq('id', id);
  if (error) throw error;
}
