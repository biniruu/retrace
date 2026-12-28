-- The height of the window. With doc_h it gives how much of a page is seen
-- without scrolling, which the scroll heatmap marks.
ALTER TABLE pageviews ADD COLUMN view_h INTEGER;
