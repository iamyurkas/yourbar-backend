-- Keep historical votes intact. Repair only incorrect caches, including
-- stale nonzero totals on recipes with no remaining votes.
WITH totals AS MATERIALIZED (
  SELECT r.id, COUNT(x.rating) AS votes, COALESCE(SUM(x.rating), 0) AS points
  FROM community_recipes r
  LEFT JOIN community_recipe_ratings x ON x.recipe_id = r.id
    AND x.user_id <> COALESCE(NULLIF(r.author_user_id, ''),
      (SELECT submitter_user_id FROM community_submissions WHERE id = r.submission_id), '')
    AND lower(trim(x.user_id)) <> 'google:' || lower(trim(r.author_google_login))
  GROUP BY r.id
)
UPDATE community_recipes AS r
SET rating_count = t.votes, rating_sum = t.points
FROM totals AS t
WHERE t.id = r.id AND (r.rating_count <> t.votes OR r.rating_sum <> t.points);
