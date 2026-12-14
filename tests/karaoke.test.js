'use strict';
const { suite, checkEach, assert, expectAll } = require('./helpers.cjs');
const { convertASS, decodeASS, MAX_ASS_BYTES } = require('../lib/karaoke'),
  { parseLRC } = require('../lib/lyrics');
const ass = (...events) => '\uFEFF[Events]\r\n' + events.join('\r\n');
const sing = (start, text, style = 'Default') =>
  'Dialogue: 0,0:00:' + start + ',0:01:00.00,' + style + ',,0,0,0,,' + text;
const read = result => parseLRC(result.text).lines;
suite
  .test(
    'ASS centiseconds, empty lead-in, negative spacers, colors, ruby continuations and four karaoke tag variants',
    () => {
      const score = ass(
          sing('10.00', String.raw`{\pos(20,40)}{\k100}{\K30}灯|<あ{\kf20}#|<か{\ko30}り{\k-5} {\k25}a{\bord1}b`)
        ),
        result = convertASS(score);
      assert.deepEqual([result.lines, result.words, result.offset, result.matched], [1, 3, 0, 0]);
      assert.deepEqual(read(result)[0].words, [
        { start: 11, end: 11.5, text: '灯' },
        { start: 11.5, end: 11.75, text: 'り ' },
        { start: 11.75, end: 12, text: 'ab' },
      ]);
    }
  )
  .from(
    'track selection, real speech order, and lyric-based regrouping with one global shift',
    () =>
      ass(
        sing('10.00', String.raw`{\k10}{\k40}Sun`, 'K2'),
        sing('09.00', String.raw`{\k200}{\k40}rise`, 'K1'),
        sing('13.10', String.raw`{\k50}Étoile`, 'K2'),
        sing('15.10', String.raw`{\k20}星{\k30}空`, 'K1'),
        sing('00.00', String.raw`{\k20}Auxiliary`, 'other'),
        sing('01.00', String.raw`{\k20}Translation`, 'noK')
      ),
    score => {
      const result = convertASS(score, '[00:04.10]Sun rise\n[00:07.10]Étoile\n[00:09.10]星 空');
      assert.deepEqual([result.lines, result.words, result.offset, result.matched], [3, 5, -6, 3]);
      assert.deepEqual(
        read(result).map(({ start, text }) => [start, text]),
        [
          [4.1, 'Sun rise'],
          [7.1, 'Étoile'],
          [9.1, '星 空'],
        ]
      );
      assert.deepEqual(
        read(result)[0].words.map(({ start, end }) => [start, end]),
        [
          [4.1, 4.5],
          [5, 5.4],
        ]
      );
    }
  )
  .test('offset requires agreement across distinct phrases; missing words survive a partial baseline', () => {
    const events = ass(...['AA', 'BB', 'CC', 'DD'].map((name, i) => sing('1' + i + '.00', '{\\k20}' + name)));
    checkEach(
      ['', '[00:01.00]AA', '[00:01.00]AA\n[00:02.00]BB\n[00:09.00]CC'],
      baseline => convertASS(events, baseline),
      result =>
        expectAll
          .equal(result.offset, 0)
          .deepEqual(
            read(result).map(l => l.text),
            ['AA', 'BB', 'CC', 'DD']
          )
          .equal(read(result)[0].start, 10)
    );
    const repeats = ass(...['01', '02', '03'].map(t => sing(t + '.00', '{\\k20}echo')));
    assert.equal(convertASS(repeats, '[00:02][00:03][00:04]echo').offset, 0);
  })
  .from(
    'UTF-8, multiple visual lines, custom event format, comments and vector drawing',
    () =>
      convertASS(
        ass(
          'Format: Style, Start, End, Text',
          String.raw`Comment: Default,0:00:02.00,0:00:10.00,{\k100}hidden`,
          String.raw`Dialogue: Default,0:00:02.00,0:00:10.00,{\p1\k20}m 1 0 l 2 3{\p0\k20}羽🦋\N{\k30}飛,行`
        )
      ),
    result => {
      expectAll
        .deepEqual(
          read(result).map(l => [l.start, l.text]),
          [
            [2.2, '羽🦋'],
            [2.4, '飛,行'],
          ]
        )
        .equal(result.words, 2);
    }
  )
  .test('rejects empty, untimed and drawing-only files', () => {
    for (const input of [
      '',
      'plain lyrics',
      ass(sing('02.00', 'no timing')),
      ass(sing('invalid', '{\\k30}text')),
      ass(sing('01.00', '{\\p1\\k10}m 1 0 l 2 3')),
    ])
      assert.throws(() => convertASS(input), /卡拉 OK/);
  })
  .from(
    'a baseline taken solely from the second of two identical choruses does not shift the song',
    () => ['North', 'South', 'East'],
    phrases => {
      const score = ass(
        ...[10, 40].flatMap(sec => phrases.map((phrase, i) => sing(sec + i + '.00', '{\\k20}' + phrase)))
      );
      const result = convertASS(score, phrases.map((phrase, i) => '[00:' + (40 + i) + ']' + phrase).join('\n'));
      expectAll
        .equal(result.offset, 0)
        .equal(result.matched, 0)
        .deepEqual(
          read(result).map(line => line.start),
          [10, 11, 12, 40, 41, 42]
        );
    }
  )
  .from(
    'ignores generated effects and nested transform commands, while retaining source karaoke dialogue',
    () =>
      ass(
        'Format: Style, Start, End, Effect, Text',
        String.raw`Dialogue: K1,0:00:01.00,0:00:09.00,fx,{\k50}★`,
        String.raw`Dialogue: K1,0:00:01.00,0:00:09.00,karaoke,{\k25\t(0,20,\clip(1,2,3,4)\k100)}Sun{\k25}light`
      ),
    score => {
      assert.deepEqual(read(convertASS(score))[0].words, [
        { start: 1, end: 1.25, text: 'Sun' },
        { start: 1.25, end: 1.5, text: 'light' },
      ]);
    }
  )
  .test('both UTF-16 BOM forms and UTF-8 decode losslessly; malformed bytes and expanded lyrics are refused', () => {
    const value = ass(sing('02.00', '{\\k20}羽🦋')),
      little = Buffer.from(value, 'utf16le');
    for (const bytes of [little, Buffer.from(little).swap16(), Buffer.from(value)])
      assert.equal(convertASS(decodeASS(bytes)).words, 1);
    assert.throws(() => decodeASS(Uint8Array.of(0xff, 0xc1)), /编码/);
    assert.throws(() => decodeASS(new Uint8Array(MAX_ASS_BYTES + 1)), /过大/);
    assert.throws(() => convertASS(value, '[00:00]'.repeat(3000) + 'X'.repeat(1000)), /过大/);
    assert.throws(() => convertASS(value, '[00:00]'.repeat(5001) + 'X'), /过大/);
    assert.throws(() => convertASS(ass(sing('00.00', '{\\k1}X'.repeat(30001)))), /过大/);
  })
  .from(
    'many same-onset lines all end with the following blank timestamp',
    () => parseLRC('[00:01]echo\n'.repeat(5000) + '[00:02]\n[00:02]alternate'),
    ({ lines }) => {
      expectAll.equal(lines.length, 5001).equal(lines[0].end, 2).equal(lines[4999].end, 2);
      assert.equal(lines.at(-1).end, undefined);
    }
  )
  .from(
    'source karaoke Comments supply all timing when Dialogue holds only generated fx lines',
    () =>
      convertASS(
        ass(
          'Format: Style, Start, End, Effect, Text',
          String.raw`Dialogue: Default,0:00:09.50,0:00:10.50,fx,{\k10}fragment`,
          String.raw`Dialogue: Default,0:00:09.75,0:00:10.50,FX,{\k10}extra`,
          String.raw`Comment: Default,0:00:01.00,0:00:02.00,template syl,{\k10}template`,
          String.raw`Comment: Default,0:00:02.00,0:00:03.00,,{\k10}hidden`,
          String.raw`   cOmMeNt:    Default,0:00:10.00,0:00:11.00, Karaoke ,{\k25}So{\k35}ra`,
          String.raw`Comment: Default,0:00:12.00,0:00:13.00,kara,{\k20}ka|<ze`
        )
      ),
    result => {
      expectAll
        .equal(result.text, '[00:10.00]<00:10.00>So<00:10.25>ra<00:10.60>\n[00:12.00]<00:12.00>ka<00:12.20>\n')
        .equal(result.words, 3);
    }
  )
  .from(
    'timed Dialogue always wins, and only valid timed karaoke Comments are read without it',
    () => sing('05.00', String.raw`{\k30}hoshi`),
    dialogue => {
      const comments = [
        'Format: Effect, Style, Start, End, Text',
        String.raw`Comment: ,Default,0:00:01.00,0:00:03.00,{\k10}hidden`,
        String.raw`Comment: code once,Default,0:00:01.00,0:00:03.00,{\k10}code`,
        String.raw`Comment: karaoke fx,Default,0:00:01.00,0:00:03.00,{\k10}hidden`,
        String.raw`Comment: karaoke,Romaji,0:00:01.00,0:00:03.00,{\k10}skip`,
        String.raw`Comment: karaoke,Default,invalid,0:00:03.00,{\k10}skip`,
        String.raw`Comment: karaoke,Default,0:00:03.00,0:00:03.00,{\k10}skip`,
        String.raw`Comment: karaoke,Default,0:00:01.00,0:00:03.00,{\k10}`,
        '[Script Info]',
        String.raw`Comment: kara,Default,0:00:01.00,0:00:03.00,{\k10}skip`,
      ];
      assert.throws(() => convertASS(ass(...comments)), /卡拉 OK/);
      const valid = String.raw`Comment: karaoke,Default,0:00:01.00,0:00:03.00,{\k10}valid`;
      assert.deepEqual(convertASS(ass(dialogue, ...comments.slice(0, -2), valid)), convertASS(ass(dialogue)));
      assert.equal(read(convertASS(ass(...comments.slice(0, -2), valid)))[0].text, 'valid');
    }
  )
  .test('a karaoke line commented out in Aegisub does not replace the timed Dialogue', () => {
    const score = ass(
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
      String.raw`Dialogue: 0,0:00:10.00,0:00:12.00,K1,,0,0,0,karaoke,{\k50}Ho{\k50}shi`,
      String.raw`Comment: 0,0:00:13.00,0:00:15.00,K1,,0,0,0,karaoke,{\k50}alt{\k50}take`,
      String.raw`Dialogue: 0,0:00:16.00,0:00:18.00,K1,,0,0,0,karaoke,{\k50}So{\k50}ra`
    );
    assert.deepEqual(
      read(convertASS(score)).map(line => line.text),
      ['Hoshi', 'Sora']
    );
  })
  .from(
    'source karaoke Comments retain the K1 and K2 main tracks in timing order',
    () =>
      ass(
        'Format: Style, Effect, Start, End, Text',
        String.raw`Comment: K2,karaoke,0:00:02.00,0:00:03.00,{\k20}空`,
        String.raw`Comment: Default,karaoke,0:00:01.00,0:00:02.00,{\k20}extra`,
        String.raw`Comment: K1,karaoke,0:00:00.00,0:00:01.00,{\k20}星`
      ),
    score => {
      assert.deepEqual(
        read(convertASS(score)).map(line => [line.start, line.text]),
        [
          [0, '星'],
          [2, '空'],
        ]
      );
    }
  )
  .from(
    'row and syllable limits apply to the event source that is read',
    () => String.raw`Comment: 0,0:00:01.00,0:00:02.00,K1,,0,0,0,karaoke,`,
    source => {
      const syllable = String.raw`{\k1}X`,
        fx = String.raw`Dialogue: 0,0:00:00.50,0:00:01.50,K1,,0,0,0,fx,` + syllable.repeat(24);
      const expected = convertASS(ass(source + syllable));
      assert.deepEqual(
        convertASS(ass((fx + '\n').repeat(6000), source + syllable)),
        expected,
        'Exclude generated effects from the source count'
      );
      // Oversized timed Dialogue is refused exactly as before; Comments are not used to get around it.
      assert.throws(() => convertASS(ass((sing('00.50', syllable) + '\n').repeat(6000), source + syllable)), /过大/);
      assert.throws(() => convertASS(ass(sing('00.50', syllable.repeat(30001)), source + syllable)), /过大/);
      assert.throws(() => convertASS(ass((source + syllable + '\n').repeat(6000))), /过大/);
      const half = source + syllable.repeat(15001);
      assert.throws(() => convertASS(ass(half, half)), /过大/);
    }
  )
  .test('vmoe-style files keep reading karaoke Dialogue when Comments only hold template code', () => {
    const score = ass(
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
      String.raw`Comment: 0,0:00:00.00,0:00:00.00,K1,,0,0,0,code once,fade = 30`,
      String.raw`Comment: 0,0:00:00.00,0:00:00.00,K1,,0,0,0,code line all,fxgroup.base = true`,
      String.raw`Comment: 0,0:00:00.00,0:00:00.00,K1,,0,0,0,code syl furi all,ci = 1`,
      String.raw`Comment: 0,0:00:10.00,0:00:16.00,K1,,0,0,0,template syl furi fxgroup base all,{\k10}!syl.text!`,
      String.raw`Comment: 0,0:00:00.00,0:00:00.00,K1,,0,0,0,template syl furi fxgroup overlay all,{\k10}!syl.text!`,
      String.raw`Dialogue: 0,0:00:10.00,0:00:16.00,K1,,0,0,0,karaoke,{\pos(320,40)}{\-A}{\k120}{\k35}星|<ほ{\k19}#|<し{\k18}空|<ぞ{\k20}#|<ら{\k-192} {\-A}{\k250}{\k30}風|<か{\k25}#|<ぜ{\k40}よ`,
      String.raw`Dialogue: 0,0:00:17.00,0:00:20.00,K2,,0,0,0,karaoke,{\pos(320,80)}{\-B}{\k50}{\k30}光|<ひ{\k20}#|<か{\k25}#|<り`
    );
    assert.equal(
      convertASS(score).text, // Expected output recorded from the reader before source-Comment support existed.
      '[00:11.20]<00:11.20>星<00:11.74>空 <00:12.12><00:12.70>風<00:13.25>よ<00:13.65>\n[00:17.50]<00:17.50>光<00:18.25>\n'
    );
  });
