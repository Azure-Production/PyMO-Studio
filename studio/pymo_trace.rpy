# PyMO Studio trace v1. Copy to the game's game/ directory, then play normally.
# Observes simple media variables, never evaluates a source expression.
init 990 python in pymo_observer:
    import os
    import re
    import json
    import hashlib
    import renpy as _engine

    _pattern = re.compile(r'^\s*(?:(?:scene|show)\s+expression|play\s+(?:music|sound)|voice)\s+([A-Za-z_]\w*)\s*(?:#.*)?$')
    _docs = {}
    _seen = set()
    _base = os.path.realpath(_engine.config.gamedir)
    _dest = os.path.join(_base, 'pymo-trace.jsonl')

    def observe(name):
        if name not in ('scene', 'show', 'play', 'play music', 'play sound', 'voice'):
            return
        try:
            filename, line = _engine.exports.get_filename_line()
            filename = filename.replace('\\', '/')
            if filename.startswith('game/'):
                filename = filename[5:]
            if not filename.endswith('.rpy') or os.path.isabs(filename) or '..' in filename.split('/'):
                return
            if filename not in _docs:
                path = os.path.realpath(os.path.join(_base, filename))
                if os.path.commonpath([path, _base]) != _base or os.path.getsize(path) > 16777216:
                    return
                with open(path, 'r', encoding='utf-8-sig') as src:
                    text = src.read()
                digest = hashlib.sha256(text.encode('utf-8')).hexdigest()
                _docs[filename] = (digest, {n: m.group(1) for n, s in enumerate(text.split('\n'), 1) if (m := _pattern.match(s))})
            digest, names = _docs[filename]
            if line not in names:
                return
            value = vars(_engine.store).get(names[line])
            if not isinstance(value, str) or len(value) > 500 or not re.search(r'\.(?:png|jpg|jpeg|webp|bmp|ogg|mp3|wav|flac|opus|m4a)$', value, re.I):
                return
            row = (filename, digest, line, value)
            if row in _seen or len(_seen) >= 25000 or (os.path.exists(_dest) and os.path.getsize(_dest) >= 8000000):
                return
            with open(_dest, 'a', encoding='utf-8') as trace:
                trace.write(json.dumps(row, ensure_ascii=False) + '\n')
            _seen.add(row)
        except Exception as exc:
            _engine.exports.log('PyMO observer: ' + str(exc))

    _engine.config.statement_callbacks.append(observe)
