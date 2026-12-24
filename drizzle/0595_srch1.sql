-- SRCH1. Только функции от аргумента, без доступа к таблицам. Те же правила, что в lib/search-fold.
CREATE FUNCTION app.srch_fold(value text) RETURNS text LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE AS $$
DECLARE
  v text; prev text;
BEGIN
  v := translate(lower(normalize(value, NFC)), 'абвгдежзийклмнопрстуфхцыэёўғқҳõğьъ‘’ʻʼ`''´', 'abvgdejziyklmnoprstufhsieeogkhog');
  v := replace(replace(replace(replace(replace(replace(v,'ч','ch'),'ш','sh'),'щ','sh'),'ю','yu'),'я','ya'),'ş','sh');
  v := trim(regexp_replace(replace(v,'ç','ch'), '[^[:alnum:]]+', ' ', 'g'));
  FOR i IN 1..8 LOOP
    prev := v;
    v := translate(replace(v,'kh','h'),'xq','hk');
    v := replace(replace(replace(replace(v,'zh','j'),'ts','s'),'yo','e'),'ye','e');
    v := regexp_replace(v, '([a-z])\1+', '\1', 'g');
    EXIT WHEN v = prev;
  END LOOP;
  RETURN v;
END;
$$;
COMMENT ON FUNCTION app.srch_fold(text) IS 'Общая запись русского и узбекского для поиска';

CREATE FUNCTION app.srch_codes(value text) RETURNS text[] LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE AS $$
DECLARE
  token text; word text; code text; prev text; d text;
  result text[] := '{}';
BEGIN
  FOREACH token IN ARRAY regexp_split_to_array(lower(normalize(value, NFC)), '[[:space:]"«»(),]+') LOOP
    CONTINUE WHEN token !~ '^[[:alpha:]‘’ʻʼ`''´]+$' OR length(regexp_replace(token,'[^[:alpha:]]','','g')) < 4;
    FOREACH word IN ARRAY ARRAY[token, app.srch_fold(token)] LOOP
      CONTINUE WHEN word !~ '^[a-z]+$';
      code := upper(left(word,1));
      prev := '';
      FOR i IN 1..length(word) LOOP
        CONTINUE WHEN i > 1 AND substr(word,i,1) IN ('h','w');
        d := substr('01230120022455012623010202', ascii(substr(word,i,1))-96,1);
        IF i > 1 AND d != '0' AND d != prev THEN code := code || d; END IF;
        prev := d;
        EXIT WHEN length(code) = 4;
      END LOOP;
      code := rpad(code,4,'0');
      IF NOT code = ANY(result) THEN result := array_append(result, code); END IF;
    END LOOP;
  END LOOP;
  RETURN result;
END;
$$;
COMMENT ON FUNCTION app.srch_codes(text) IS 'Коды Soundex слов имени и названия, только для подбора';

CREATE FUNCTION app.srch_typo(value text, term text) RETURNS boolean LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE AS $$
DECLARE
  w text; n int := length(term); budget int := CASE WHEN n < 8 THEN 1 ELSE 2 END;
  a int[]; b int[]; c int[]; best int; cost int;
BEGIN
  IF n NOT BETWEEN 4 AND 64 OR term !~ '^[[:alpha:]]+$' THEN RETURN false; END IF;
  FOREACH w IN ARRAY regexp_split_to_array(lower(value), '[^[:alnum:]@._-]+') LOOP
    CONTINUE WHEN abs(length(w)-n) > budget OR w !~ '^[[:alpha:]]+$';
    b := ARRAY(SELECT generate_series(0,n));
    FOR i IN 1..length(w) LOOP
      c := ARRAY[i];
      best := i;
      FOR j IN 1..n LOOP
        cost := least(b[j+1]+1,c[j]+1,b[j]+(substr(w,i,1) <> substr(term,j,1))::int);
        IF i > 1 AND j > 1 AND substr(w,i,1) = substr(term,j-1,1) AND substr(w,i-1,1) = substr(term,j,1)
          THEN cost := least(cost,a[j-1]+1); END IF;
        c[j+1] := cost;
        best := least(best,cost);
      END LOOP;
      EXIT WHEN best > budget;
      a := b;
      b := c;
    END LOOP;
    IF best <= budget AND b[n+1] <= budget THEN RETURN true; END IF;
  END LOOP;
  RETURN false;
END;
$$;
COMMENT ON FUNCTION app.srch_typo(text,text) IS 'Уточнение сходства отобранных слов, включая перестановку соседей';
GRANT EXECUTE ON FUNCTION app.srch_fold(text), app.srch_codes(text), app.srch_typo(text,text) TO hub_app, hub_auth;
