-- Preserve historical votes. Only rebuild cached totals for affected recipes.
UPDATE community_recipes
SET (rating_count, rating_sum) = (
  SELECT COUNT(*), COALESCE(SUM(rating), 0)
  FROM community_recipe_ratings
  WHERE recipe_id = community_recipes.id
    AND user_id <> COALESCE(community_recipes.author_user_id, '')
    AND user_id <> 'google:' || lower(trim(community_recipes.author_google_login))
)
WHERE EXISTS (
  SELECT 1 FROM community_recipe_ratings
  WHERE recipe_id = community_recipes.id
    AND (user_id = community_recipes.author_user_id
      OR user_id = 'google:' || lower(trim(community_recipes.author_google_login)))
);
